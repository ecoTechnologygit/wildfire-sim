# emberline — full architecture and science deep dive

This is a from-the-source-code walkthrough of how `emberline` (the wildfire
simulator in this repo) is actually built and what it actually computes.
Nothing here is abstracted away or simplified for narrative — every claim
below is tied to a real file and, where it matters, a real line range, so you
can go read the code yourself. Where the project's own model card
(`docs/MODEL_CARD.md`) already states something precisely, this document
quotes it rather than paraphrasing loosely. Where this document goes further
than the model card, it's because it's explaining *mechanism* (how the code
achieves the claim), not just *claim*.

Repo root: `/tmp/wildfire-sim`. Stack: TypeScript, React 19, Zustand 5,
MapLibre GL JS 5.6, Vite, Vitest, Playwright. `src/` is ~24,500 lines across
~140 files; 68 of those are test files.

---

## Table of contents

1. [30-second summary](#1-30-second-summary)
2. [Repository map](#2-repository-map)
3. [Architecture](#3-architecture)
   - [3.1 Layering](#31-layering)
   - [3.2 The grid — `SimGrid`](#32-the-grid--simgrid)
   - [3.3 The engine — `SimulationEngine`](#33-the-engine--simulationengine)
   - [3.4 Determinism and RNG streams](#34-determinism-and-rng-streams)
   - [3.5 State layer — the Zustand store](#35-state-layer--the-zustand-store)
   - [3.6 Rendering layer](#36-rendering-layer)
   - [3.7 Data ingestion layer](#37-data-ingestion-layer)
   - [3.8 Concurrency — Web Workers](#38-concurrency--web-workers)
   - [3.9 Ensemble subsystem](#39-ensemble-subsystem)
   - [3.10 Calibration subsystem](#310-calibration-subsystem)
   - [3.11 Validation / benchmark subsystem](#311-validation--benchmark-subsystem)
   - [3.12 Run manifest and reproducibility](#312-run-manifest-and-reproducibility)
4. [The science](#4-the-science)
   - [4.1 The cellular-automaton probability model](#41-the-cellular-automaton-probability-model)
   - [4.2 Rothermel (1972) surface fire spread](#42-rothermel-1972-surface-fire-spread)
   - [4.3 Byram fireline intensity](#43-byram-fireline-intensity)
   - [4.4 Van Wagner (1977) crown-fire initiation](#44-van-wagner-1977-crown-fire-initiation)
   - [4.5 Nelson/NFDRS4 dead-fuel moisture](#45-nelsonnfdrs4-dead-fuel-moisture)
   - [4.6 Mass-consistent 3-D terrain wind](#46-mass-consistent-3-d-terrain-wind)
   - [4.7 Albini/RandomFront ember spotting](#47-albinirandomfront-ember-spotting)
   - [4.8 The risk index (explicitly not physics)](#48-the-risk-index-explicitly-not-physics)
5. [Data sources](#5-data-sources)
6. [What I would improve](#6-what-i-would-improve)
7. [How to verify any of this yourself](#7-how-to-verify-any-of-this-yourself)
8. [Closing assessment](#8-closing-assessment)

---

## 1. 30-second summary

emberline is a **probabilistic cellular automaton (CA)** wildfire spread
simulator. Every grid cell is one of `Fuel | Burning | Burned`. Each tick,
every burning cell proposes ignition to its 8 neighbors with a probability
derived from the **Rothermel (1972)** surface-fire spread-rate equation,
evaluated with the cell's actual fuel model, wind, slope, and dead-fuel
moisture. On top of that physical core sit optional, clearly-labeled
extensions: **Van Wagner** crown-fire *initiation* (diagnostic only, does not
change spread), **Albini/RandomFront** ember spotting (research-only, off by
default), a **Nelson/NFDRS4** dead-fuel-moisture pipeline driven by live
weather, and a **3-D mass-consistent terrain wind solve**. Around that
physics core is a full product: a React/MapLibre map UI, a Zustand store that
owns engine lifecycle and provider orchestration, a Web-Worker ensemble mode
for uncertainty quantification, an offline calibration/optimization
pipeline, and a historical-fire replay benchmark with a regression ratchet.

The project's own documentation discipline is unusually strict: every
physics claim in `docs/MODEL_CARD.md` is generated or verbatim-checked
against the source it describes (`npm run docs:tables`, `docs.test.ts`), so
the docs cannot silently drift from the code. This document is independent
of that generator — it's my own read of the source — but it agrees with the
model card everywhere they overlap, and I flag the few places I go further.

---

## 2. Repository map

```
src/
  engine/                  — pure TypeScript simulation core (no DOM)
    engine.ts              — SimulationEngine: the tick loop (794 lines)
    grid.ts                — SimGrid: typed-array cell storage (171 lines)
    types.ts                — domain types, fuel catalog, defaults
    rothermel.ts            — Rothermel/Albini/Byram physics (440 lines)
    crown.ts                — Van Wagner crown-fire initiation (diagnostic)
    spotting.ts              — Albini/RandomFront ember transport (research)
    envEffects.ts            — declares what each weather field actually drives
    factors.ts                — SpreadFactor extension-point registry (empty in prod)
    risk.ts                   — heuristic "convergence risk" chip
    rng.ts                     — mulberry32 PRNG + seed-derivation utilities
    data/                      — provider implementations (live data sources)
    workers/                    — ensembleWorker.ts, windFieldWorker.ts
    ensemble/                    — seed schedule, snapshotting, aggregation, manifest
    calibration/                  — offline parameter-fitting pipeline
    validation/                    — historical GeoMAC replay benchmark
    __fixtures__/historical/        — byte-pinned historical fire fixtures
    __tests__/                       — ~40 engine/data/state test files
  state/
    store.ts                — the entire app's Zustand store (1,276 lines)
    events.ts                 — tiny non-React paint/invalidate/grid event bus
  ui/
    MapView.tsx              — imperative MapLibre lifecycle
    fireLayer.ts               — custom WebGL2 fire raster layer (701 lines)
    fireOutputsLayer.ts          — derived-quantity color compositor
    elevationLayer.ts, moistureLayer.ts — CPU RGBA compositors
    ensembleLayer.ts, detectionsLayer.ts — ensemble/detections overlays
    Legend.tsx, StatusBar.tsx, PlaybackBar.tsx, EnsembleBar.tsx, DetectionsBar.tsx
    panels/                    — SimulationPanel, EnvironmentPanel, FactorsPanel, CrownDiagnosticsPanel
    controls/                    — WindDial, Slider, Toggle (pure, no store access)
    __tests__/                     — ~15 UI behavior test files
  App.tsx, main.tsx           — composition root
scripts/                       — validate.ts, calibrate.ts, benchmark.ts, docTables.ts, run.mjs (esbuild Node runner)
docs/MODEL_CARD.md              — the project's own generated/verified physics & policy doc
e2e/                              — one Playwright real-browser smoke test + harness page
.omp/line/                          — this repo's own assembly-line task history (T1–T19), ideas, improvements
```

---

## 3. Architecture

### 3.1 Layering

```mermaid
flowchart TB
    subgraph UI["UI layer (React, imperative MapLibre)"]
        MapView["MapView.tsx"]
        FireLayer["fireLayer.ts (WebGL2 custom layer)"]
        Panels["panels/ + Legend/StatusBar/bars"]
    end
    subgraph State["State layer"]
        Store["store.ts (Zustand)"]
        Events["events.ts (paint/invalidate/grid)"]
    end
    subgraph Engine["Engine layer (pure TS, no DOM)"]
        SimEngine["SimulationEngine (engine.ts)"]
        Grid["SimGrid (grid.ts)"]
        Physics["rothermel.ts / crown.ts / spotting.ts"]
    end
    subgraph Data["Data layer"]
        Providers["ProviderSet (elevation/fuel/moisture/EVT/CBH/wind)"]
        Live["USGS 3DEP · LANDFIRE · Open-Meteo · gridMET · FIRMS CSV"]
        Cache["IndexedDB (moisture snapshots, complete profiles)"]
    end
    subgraph Concurrency["Workers"]
        EnsembleWorker["ensembleWorker.ts"]
        WindWorker["windFieldWorker.ts"]
    end

    Panels -- "Zustand selectors" --> Store
    MapView -- "on(paint/invalidate/grid)" --> Events
    Store -- "emits" --> Events
    Store -- "owns (module-private)" --> SimEngine
    SimEngine --> Grid
    SimEngine --> Physics
    Store --> Providers
    Providers --> Live
    Providers --> Cache
    Store -- "spawns" --> EnsembleWorker
    Store -- "spawns" --> WindWorker
    EnsembleWorker -- "constructs standalone" --> SimEngine
    FireLayer -- "reads engine.ignitedCells/retiredCells/crownChangedCells" --> SimEngine
```

The important structural decision: **the `SimulationEngine`, its `SimGrid`,
and every provider live outside Zustand**, in module-private variables inside
`store.ts` (`published`/`preparing`/`failed` `Generation` objects,
`store.ts:150-173`). Zustand only holds compact UI metadata (status strings,
small numeric summaries, arrays of a few hundred elements at most). This
matters because the grid itself is potentially hundreds of thousands of
cells across a dozen typed arrays — putting that in a React-observed store
would make every tick a diffing catastrophe. Instead, the engine mutates its
own typed arrays every tick, and the UI is notified via a **3-event, Set-backed,
non-React event bus** (`src/state/events.ts:1-29`): `paint`, `invalidate`,
`grid`. `MapView` subscribes once and calls imperative WebGL update
functions directly — no React re-render is on the hot path at all.

### 3.2 The grid — `SimGrid`

`src/engine/grid.ts:35-171`. One flat `row * cols + col`-indexed struct-of-arrays.
Row 0 is the **north** edge of the bounding box. Every per-cell quantity is
its own typed array, chosen for the tightest lossless representation:

| Array | Type | Meaning |
|---|---|---|
| `state` | `Uint8Array` | `CellState`: Fuel / Burning / Burned |
| `fuel` | `Uint8Array` | FBFM40 fuel-model code (0–255) |
| `elevation` | `Float32Array` | meters |
| `evt` | `Int16Array` | LANDFIRE EVT thematic code, `-9999` = nodata |
| `canopyBaseHeightM` | `Float32Array` | LF2022 CBH, `NaN` = nodata |
| `deadFuelMoisture{1,10,100}hPct` | `Float32Array` × 3 | percent oven-dry mass |
| `burnTimer` | `Uint16Array` | remaining residence ticks |
| `ignitionTick` | `Int32Array` | tick of ignition, `-1` = never |
| `headFireRosMPerMin`, `firelineIntensityMWPerM` | `Float32Array` | write-once per source cell, `NaN` sentinel for "never evaluated" |
| `crownClassification`, `crownDiagnosticReason` | `Uint8Array` | Van Wagner diagnostic state |
| `ignitionAttribution` | `Uint8Array` | bitmask: 1=local, 2=ember, 3=both |
| `emberSourceCell`, `localSourceCell`, `crownSourceCell` | `Int32Array` | provenance, `-1` = none |

The 8-neighbor geometry (`dirs: readonly DirEntry[]`) is precomputed once in
the constructor (`grid.ts:118-133`): for each of the 8 `(dr, dc)` offsets it
stores the Euclidean distance in meters (`distM = hypot(dr,dc) * cellSizeM`,
so diagonals are √2× farther) and a unit "toward" vector `(ue, un)` used to
project wind/slope onto that specific neighbor direction. This precomputation
is what lets the tick loop be allocation-free — direction geometry is looked
up, never recomputed, every tick.

`SimGrid.simSeed` (`grid.ts:43,96`) is `config.simSeed ?? config.seed` — a
deliberate **separation of terrain identity from simulation-randomness
identity** that the ensemble subsystem depends on (§3.9, §3.4).

### 3.3 The engine — `SimulationEngine`

`src/engine/engine.ts:81-794`. Constructed with a `GridConfig`, a
`ProviderSet`, an `EnvironmentField`, tuning overrides, and a list of
`SpreadFactor`s (empty in production — see §6). No DOM dependency: runs
identically in the main thread, inside a Web Worker, or under Vitest.

**Readiness.** The constructor kicks off elevation and fuel providers
*in parallel* (`engine.ts:243-251`), then chains dead-fuel moisture *after*
both settle (`:252-253`) — moisture validity is masked by which cells are
burnable, so it structurally cannot start earlier. Optional wind-field and
factor `prepare()` calls are enqueued independently. Two *separate* readiness
promises exist beyond the main `ready`: `spottingReady` (LANDFIRE EVT,
mandatory only if spotting is used, fail-closed for spotting) and
`crownReady` (LF2022 CBH, its failure is caught and just makes crown
diagnostics "unavailable" — it never blocks ordinary surface simulation).
This three-tier readiness (`ready` / `spottingReady` / `crownReady`) is the
mechanism by which a missing/failed optional data layer degrades gracefully
instead of blocking the whole simulation.

**The tick — `step()`, `engine.ts:427-674`.** This is the actual physics
loop, and it runs in three explicit phases over a **frozen frontier**
(the current-tick's `burning` array is snapshotted into `this.frontier`
before any proposal is computed, so nothing can spread twice or in the wrong
order within one tick):

```
Phase 0 (per source, once): resolve this source's local weather sample,
  compute its wind "toward" unit vector, pick whichever source has the
  highest heuristic risk score as the tick's "representative" env sample
  for the UI. Cached into per-source Float64Arrays (sourceWindSpeed,
  sourceWindFrom, sourceHumidity, sourceAirTemp, sourceWindTowardE/N) so
  Phase 1/2/3 never re-sample the environment field.

Phase 1 (per source × 8 neighbors): ordinary local spread proposals.
  For each Fuel neighbor, compute the directional Rothermel spread rate
  (§4.2), convert it to a per-tick ignition probability, cap it, and draw
  one uniform random number. If it wins, the neighbor is added to
  `proposalTargets` (deduplicated) and marked in `localProposal`.

Phase 2 (per source, sorted-frontier order): crown-fire initiation
  classification (diagnostic only — §4.4). Computes the source's own
  wind-aligned head-fire ROS and Byram intensity ONCE (write-once, NaN
  sentinel), classifies it against the Van Wagner threshold, and pushes a
  ring-buffer diagnostic event. Never touches proposalTargets/localProposal.

Phase 3 (per source, only if spotting enabled): ember-spotting proposals
  (research-only — §4.7). Uses the exact intensity/wind values Phase 2
  computed, an isolated RNG stream, and lands (or rejects, with a typed
  reason code) each candidate ember on the grid.
```

After all three phases: `proposalTargets` is sorted (deterministic commit
order), every currently-burning cell's `burnTimer` is decremented and
retired to `Burned` if it hits zero, then every winning proposal target is
committed to `Burning` in one pass — **local and ember ignitions commit
together**, so a cell that ignites this tick cannot itself propose to a
neighbor until the *next* tick (a one-tick causality guarantee). `tick++`
happens last.

**Why this is allocation-free.** Every per-tick scratch structure — the
frontier array, the ember frontier, the local/ember proposal bitmaps, the
per-cell source Float64Arrays, the single `InfluenceContext` object handed
to every factor call — is allocated *once* in the constructor and reused by
truncating/refilling (`.length = 0`, `.fill(0)`) every tick. The engine's own
comment on `ctx` (`engine.ts:169-179`) documents a real, measured
GC/toolchain pathology they hit and fixed: exposing `grid` as a second
*enumerable own property* on the reused context object (instead of a getter)
"measurably regresses this codebase's test tooling (traced to well over
1000x on affected specs)" even though the referenced object never changes
identity. That's a genuinely interesting fact about how V8/Vitest handles
object shape stability — worth knowing if you ever touch that file.

**Change-tracking for the renderer.** `ignitedCells`, `retiredCells`, and
`crownChangedCells` (`engine.ts:384-397`) are getters over buffers that are
cleared at the top of every `step()` and populated during it. This is what
lets the WebGL renderer (§3.6) repaint only the cells that actually changed,
instead of rescanning the whole grid every tick.

### 3.4 Determinism and RNG streams

The engine uses **mulberry32**, a 32-bit xorshift-style PRNG
(`src/engine/rng.ts:9-18`), plus a `deriveSeed(seed, streamId)` hash
function (`:28-33`) used to fork independent streams from one root seed.
Four *provably independent* streams exist, and the separation is load-bearing
for reproducibility claims:

1. **Sequential local-spread stream**: `mulberry32(deriveSeed(simSeed, 0))`,
   drawn once per Phase-1 neighbor attempt, in frontier/neighbor iteration
   order — reseeded identically on `reset()`.
2. **Addressed local-spread stream** (only while spotting is active):
   `mulberry32At(deriveSeed(deriveSeed(simSeed, tick+1), (from*size+to) >>> 0))` —
   a *stateless*, per-`(tick, from, to)`-addressed draw. This exists so that
   **enabling spotting never perturbs the disabled-case sequential stream**:
   turning ember spotting on/off doesn't change a single bit of local-spread
   history, because local spread switches to a fully-addressed formula the
   instant spotting is active, rather than sharing draws with it.
3. **Per-source ember stream**: `deriveSeed(deriveSeed(simSeed, 0x454d4245 /* "EMBE" */), tick*size+from)`,
   consumed through a reusable `MulberrySequence` (`rng.ts:42-54`) to avoid
   allocating a closure per source per tick.
4. **Ensemble member stream** (§3.9): `deriveSeed(deriveSeed(gridSeed, 0x454e534d /* "ENSM" */), memberIndex)`.

The `simSeed` / `seed` split on `GridConfig` (`grid.ts:41-43`) is what makes
ensemble mode possible: `seed` identifies terrain/input generation (kept
bit-identical across members), `simSeed` identifies only the simulation's own
randomness (varied per member). Two engines built from the same
`(seed, bbox, providers)` but different `simSeed` see identical terrain,
identical moisture, identical wind, and diverge only in which neighbor
ignites first.

### 3.5 State layer — the Zustand store

`src/state/store.ts`, 1,276 lines, one `create<SimStore>()` call. The
`SimStore` interface (`store.ts:71-136`) is large — roughly a dozen logical
slices in one flat object: playback (`running`/`speedTps`/`stats`),
representative weather (`env`/`risk`/`environmentMode`/`weatherStatus`),
grid/factors/calibration provenance (`gridInfo`/`factors`/`spreadScale`/
`factorOrigins`), generation/input lifecycle (`fuelData`/`elevationData`/
`moistureData`/`engineStatus`/`inputProfile`/`runManifest`), display/output
controls, moisture-profile persistence, run-archive export/import,
spotting/crown diagnostics, map viewport, app mode, and two entire parallel
sub-slices for ensemble mode and detections mode.

**Generation lifecycle.** This is the core pattern and it's worth
understanding precisely, because it's what makes "click a slider, get a
consistent new run" safe. A `Generation` (module-private, `store.ts:150-173`)
bundles one `SimulationEngine`, its `ProviderSet`, its manifest, its raw
artifact bytes, and an `EnginePublicationLifecycle` object
(`{ state: 'private' | 'published' | 'superseded' }`, `engine.ts:43-48`) that
the engine itself reads via a getter (`publicationStatus`, `engine.ts:336-338`)
to decide whether it's allowed to mutate (`runnable`, `:341-343`). The store
tracks three pointers: `published` (the one Zustand currently reflects),
`preparing` (a generation under construction, not yet visible), `failed`
(a construction that errored, retained for the RECOVERY UI).

```mermaid
stateDiagram-v2
    [*] --> private: buildGeneration()
    private --> preparing_ptr: begin(spec) stores it as `preparing`
    preparing_ptr --> published: watch() — after engine.ready + spottingReady + crownReady.catch(), manifest built, id still current
    preparing_ptr --> failed_ptr: watch() rejects
    published --> superseded: begin(spec) on prior published, when a NEW preparing generation starts
    failed_ptr --> published: cancelReplacement() restores prior superseded generation
    superseded --> disposed: prior generation released after successful swap
```

A **superseded** engine is retained (not disposed) purely as visual context
— the map keeps showing it — but `interactive()` (`store.ts:191-192`)
requires *both* a `published` generation in `ready` status *and* Zustand's
own `engineStatus === 'ready'`, so no store action can mutate a superseded
engine. On `watch()` success (`store.ts:693-705`): manifest is stored,
`published` pointer swaps, the old generation's provider captures are
released, the engine's `onTick` listener is re-wired, and `grid` +
`invalidate` events fire. On failure the private generation is marked
`error`, moved into `failed`, and the *prior* generation is either kept
superseded (ordinary case) or — specifically for a terrain-wind seam
replacement — immediately restored to `published` while `engineStatus`
reports `error` with wind-specific detail (`:706-724`). Every generation
rebuild calls `stopTimer()` first, and provider-status callbacks
double-check that their generation is still the current `preparing` one
before writing to Zustand (`:270-273`, `:301-306`) — stale async callbacks
from a superseded/discarded generation cannot corrupt live state.

**Fallback is never silent.** There is no "if live fetch fails, quietly
substitute synthetic data" path anywhere in the production store. A failed
live generation surfaces `engineStatus: 'error'` and the RECOVERY control
(`RETRY LIVE` / `CANCEL`); if the operator explicitly wants an offline run,
`retryOfflineFallback(profileId)` builds a generation from a previously
*operator-saved*, hash-verified "complete profile" captured in IndexedDB
(`completeProfile.ts`) — never from freshly-generated synthetic terrain.
`saveCompleteOfflineProfile()` itself only works on an already-`ready` live
generation with every mandatory artifact present.

**Play/pause/step loop.** `play()` (`store.ts:825`) captures the currently
published engine by reference (`target`), and drives it with
`window.setInterval(() => advance(target), Math.max(25, 1000 / speedTps))`.
Default `speedTps` is 10 → 100 ms nominal tick period; the hard floor is
25 ms (40 ticks/s max). Every interval firing re-checks `interactive()` and
`published.engine === target` before stepping — if a generation swap happens
mid-playback, the stale timer self-terminates instead of stepping a
disposed/superseded engine. This is a **wall-clock playback pacer**, not a
physics timestep: the actual simulated time-per-tick (`minutesPerTick`) is
computed once from `cellSizeM / REFERENCE_CELL_M` (§4.1) and is completely
decoupled from how fast `setInterval` actually fires — a throttled
background tab just plays back slower, it never desyncs physics.

**Ensemble/detections modes** are structurally symmetric: each is scoped to
one `published` generation id, each tears its sibling mode down on entry
(`enterEnsembleMode()` calls `exitDetectionsMode()` and vice versa, at every
store-level entry point — not just UI button disabling, so keyboard/
programmatic entry can't leave both modes half-active), and each aborts
cleanly on generation swap.

### 3.6 Rendering layer

The map is **MapLibre GL JS** (`maplibre-gl` 5.6), with a dark style and a
Carto raster basemap (`MapView.tsx:12-33`). Three genuinely different
rendering strategies coexist:

**1. The live fire raster — a custom WebGL2 layer, not GeoJSON.**
`FireRasterLayer` (`src/ui/fireLayer.ts:374-701`) implements MapLibre's
`CustomLayerInterface` directly (`type:'custom', renderingMode:'2d'`). It
owns one GL texture and a 4-vertex quad (`TRIANGLE_STRIP`, no per-cell
geometry, no instancing) whose corners are the grid bbox projected to
Mercator (`projectFireQuad`). All per-cell work happens in the **fragment
shader**, sampling a texture that encodes the whole grid.

In `base` display mode, that texture is `RG32I` (integer format) — one texel
per cell, losslessly packing four fields into two 32-bit integers:

```ts
// R = raw ignitionTick (full Int32 range, -1 = never)
// G = packed metadata: state (bits 0-1) | attribution (bits 2-3) | crown (bits 4-5)
export function encodeFireTexel(fields: FireTexelFields): readonly [number, number] {
  const meta = (fields.state & 0x3) | ((fields.attribution & 0x3) << 2) | ((fields.crown & 0x3) << 4);
  return [fields.ignitionTick | 0, meta];
}
```

The fragment shader reads this with `texelFetch` on an `isampler2D`, computes
`age = u_tick - ignitionTick` in-shader, buckets it against a baked-in
`AGE_BUCKETS`/`EMBER_RAMP` color table, and adds deterministic per-cell
pixel jitter — meaning **a still-burning cell's flame color animates every
frame purely from the `u_tick` uniform, with zero CPU repaint or GPU
re-upload**. Other display modes (`fuel`, `elevation`, `moisture`, `outputs`)
instead CPU-composite an `RGBA` texture per cell (because those modes mix
arbitrary derived values that don't fit the 2-bit-packed hot path) and
sample it with ordinary bilinear filtering.

**Dirty tracking is genuinely incremental**, not a full-grid rescan:
`tickUpdate()` (`fireLayer.ts:550-569`) always repaints `engine.retiredCells`
(Burning→Burned, every mode needs to see this), and in `base` mode *only*
`engine.ignitedCells` and `engine.crownChangedCells` — the exact three
change-views the engine computes during `step()` (§3.3). GPU uploads are
coalesced: `flush()` picks the smallest sufficient upload — a full
`texImage2D` on resize, a full-grid `texSubImage2D` on a full invalidate, or
(the common case) a **dirty row-band** `texSubImage2D` using WebGL2's
`UNPACK_ROW_LENGTH`/`UNPACK_SKIP_ROWS` to upload only the contiguous row
span between the min and max changed row. Uploads are scheduled via
`requestAnimationFrame`, coalesced to at most one flush per frame, with a
150 ms timer fallback when `document.hidden` (a backgrounded tab still
eventually flushes, just at a coarser cadence).

**2. Ensemble aggregate — a MapLibre `canvas` raster source.**
`EnsembleRasterOverlay` (`src/ui/ensembleLayer.ts:61-101`) is deliberately
the simplest of the three: one `<canvas>`, a full `cols×rows` repaint via
`putImageData` on every render call (run completion or layer/quantile
switch — not per simulated tick, since ensemble runs don't stream member
progress into the map), registered as a MapLibre `canvas` source at opacity
0.82. No shaders, no dirty tracking, no per-tick anything — appropriate,
since ensemble aggregates only change a few times per run, not 10–40×/second.

**3. Detections — native MapLibre GeoJSON, three layers.**
`detectionsLayer.ts` maintains footprint-ellipse polygons (VIIRS scan×track,
display-only, never drives ignition), candidate points (colored by
confidence, greyed if operator-rejected), and unburnable-cell markers — all
via ordinary `setData()` calls and MapLibre style `case`/`match` paint
expressions.

**Store↔renderer coupling is event-driven, not React-driven.** `MapView`'s
`useEffect(..., [])` runs once, subscribes to `paint`/`invalidate`/`grid`,
and never re-renders on tick. The store's `onTick` listener
(`store.ts:727-741`) updates Zustand's small metric fields *and* emits
`simEvents.emit('paint')` in the same call — React components that selected
`stats`/`env`/`risk` re-render (cheaply, since those are scalars), while the
expensive raster repaint happens entirely outside React through the event
callback.

### 3.7 Data ingestion layer

Every input source implements the same minimal contract
(`src/engine/data/providers.ts:107-117`):

```ts
interface LayerProvider {
  readonly id: string;
  readonly source: DataSourceRef;         // { name, mode: manual|synthetic|live|replay|planned, url?, note? }
  fill(grid: SimGrid): void | Promise<void>;
  dispose?(): void;
  prepared?(): PreparedProviderResult | null;
  takePrepared?(): PreparedProviderResult | null;   // transfer ownership once
  releasePrepared?(): void;
}
```

`ProviderSet` requires `elevation`, `fuel`, `deadFuelMoisture`; `spottingEligibility`
(EVT) and `crown` (CBH) and `windField` are optional, each fail-closed for
exactly the feature that needs it (§3.3). `PreparedProviderResult`
(`providers.ts:44-66`) is the manifest-facing identity: provider id/version,
request/retrieval/valid times, coverage %, resolution, nodata policy, and
**immutable raw artifact bytes** — the exact response bytes are retained so
a run can be replayed byte-for-byte later.

**Live sources, in the order the engine actually needs them:**

- **USGS 3DEP elevation** (`usgs3dep.ts`) — one bounded ImageServer export
  request (bbox expanded by a 1-cell collar, `≤2048×2048` px,
  `pixelType=F32`), decoded via the `geotiff` npm package with strict affine
  validation (rejects rotated/skewed transforms), resampled to cell centers
  by geographic bilinear interpolation. **100% coverage is required** — any
  single invalid target throws and the whole provider fails, not a partial
  install.
- **LANDFIRE LF2024 FBFM40 fuel** (`landfire.ts`) — same ImageServer
  pattern, `pixelType=S16`, nearest-neighbor mapped to fuel codes; unknown
  codes fall back to barren (`NB9`), not a crash, since off-CONUS/ocean
  pixels are expected at grid edges.
- **LANDFIRE LF2024 EVT** (`landfireEvt.ts`) — a companion raster used only
  for ember-spotting eligibility (§4.7); strict thematic-metadata validation
  (must be `S16`, nodata exactly `-9999`, ~30 m native resolution); rejects
  if any *burnable* cell lacks coverage.
- **LANDFIRE LF2022 CBH** (`landfireCbh.ts`, referenced by scouts) — a
  **deliberately mismatched vintage** (2022 canopy paired with 2024
  fuel/vegetation), disclosed verbatim as `MIXED-VINTAGE · LF2022 CBH /
  LF2024 FUEL-VEGETATION` — used only for the diagnostic-only crown module.
- **Open-Meteo weather** (`openMeteo.ts`) — builds a ≤100-point lattice at
  ~3 km spacing covering the grid bbox, fetches `temperature_2m`,
  `relative_humidity_2m`, `wind_speed_10m`, `wind_direction_10m` at hourly
  cadence for 7 days, validates unit strings and a contiguous 168-hour
  timeline, and exposes a lazily-interpolated `EnvironmentField` (linear for
  speed/RH/temp, circular for direction).
- **Open-Meteo NBM + gridMET dead-fuel moisture** (`openMeteoMoisture.ts` +
  `gridmet.ts` → `nelson.ts`, orchestrated by `liveDeadFuelMoisture.ts`) —
  fetches a 73-hour NCEP NBM hourly lookback and a gridMET 100-hour daily
  moisture grid **concurrently**, decodes gridMET from a **hand-written
  CDF-1 NetCDF parser** (not a third-party NetCDF library — `gridmet.ts:30-148`,
  validates dimension/attribute layout, scale/offset/fill conventions, and
  asserts the request stays inside a CONUS mainland polygon), runs the
  Nelson/NFDRS4 conditioning (§4.5) on the NBM series, then bilinearly
  installs 1 h/10 h onto the grid (100 h comes directly from gridMET).
  Results are hashed and persisted to **IndexedDB** (`moistureStorage.ts`,
  schema 3, DB name `emberline-moisture-inputs-v3`) with an explicit
  freshness policy: `VERIFIED ≤48h` by default, an opt-in `DEGRADED ≤72h`
  mode labeled `NOT FOR OPERATIONAL DECISIONS` in the UI.
- **NASA FIRMS active-fire detections** (`firmsDetections.ts`) — **file-import
  only, deliberately**: the module's own header states the keyless static
  VIIRS CSV download is "not CORS-enabled for live fetch," so the honest
  design is an operator-supplied CSV, parsed strictly (exact 13-column
  schema), filtered by a cutoff time and confidence policy, reviewed/
  rejectable per-row, then confirmed into tick-0 ignitions.

**Offline fallback is exact-replay, not synthetic substitution in
production.** `synthetic.ts` (deterministic fractal-noise fuel/elevation) is
a real, tested module, but it's wired only into test fixtures and the
calibration/validation harnesses — the production store's live branch
(`store.ts:307-357`) always builds live providers, and its only fallback
path (`retryOfflineFallback`) replays a previously-captured, hash-verified
"complete profile," not synthetic terrain. This is a meaningful design
choice: it means an operator can never be shown a plausible-looking fire on
fabricated terrain without knowing it.

### 3.8 Concurrency — Web Workers

Two independent worker protocols, both with an inline (non-worker) fallback
for SSR/tests/environments without `Worker`.

**Ensemble worker** (`src/engine/workers/ensembleWorker.ts`). Message
protocol:
```
main → worker:  {type:'init', snapshot, scenario}         (sent once per worker)
main → worker:  {type:'run', requestId, memberSeed}         (one per member)
worker → main:  {type:'result', requestId, memberSeed, arrivalTicks: Uint16Array}  (transferred, not copied)
worker → main:  {type:'error', requestId, error: string}
```
`runEnsembleMembers` spawns `min(navigator.hardwareConcurrency ?? 4, memberCount)`
workers, `init`s each with the same frozen snapshot, then round-robins `run`
requests across worker "lanes" — each lane dispatches its next unclaimed
member index the instant its previous result lands. Because results are
written into a pre-sized array **by member index** (not by arrival/completion
order), the aggregate is byte-identical regardless of worker count or
scheduling — order-independence is structural, not incidental.

**Wind-field worker** (`src/engine/workers/windFieldWorker.ts`). Protocol:
```
main → worker: {type:'solve', requestId, frames, mesh, options, extras}
worker → main: {type:'solved', requestId, series, elapsedMs?, peakMemoryBytes?}
worker → main: {type:'error', requestId, error}
```
Enforces a hard resource budget before spawning — `128×128` cells max, `25`
levels max, `128 MiB` estimated allocation max (`156 * rows*cols*levels + 4`
bytes) — and rejects oversized requests before doing any work. Solved
`Float32Array`s (east/north/vertical wind components, per frame) are
transferred, not copied, back to the main thread.

### 3.9 Ensemble subsystem

Ensemble mode runs the *same* published terrain/moisture/wind snapshot
through N independent simulation streams to answer "how much does outcome
vary given weather-driven spread randomness alone, holding everything else
fixed?"

- **Snapshot, not re-fetch**: `ensembleSnapshotFromGeneration` copies the
  published engine's typed arrays (elevation, fuel, 3× moisture, EVT) and
  normalized weather bytes into an `EnsembleSnapshot` (`ensemble/types.ts`).
  Members never touch the network — `snapshotProviders.ts` wraps the frozen
  arrays in synchronous replay-mode `LayerProvider`s. This is why member
  results are reproducible: nothing time-dependent or network-dependent can
  vary between members or between a live run and a later replay of the same
  manifest.
- **Seeds**: `deriveMemberSeeds(gridSeed, N)` = `deriveSeed(deriveSeed(gridSeed, 0x454e534d), i)`
  for `i in 0..N-1` — deterministic, and independent of every other RNG
  stream in the engine (§3.4). Each member is a fully standalone
  `SimulationEngine` built with `simSeed: memberSeed`, `factors: []`, no
  network I/O, that ignites every scenario cell at tick 0 and steps exactly
  `horizonTicks` times.
- **Horizon**: presets are 60/180/360/720/1440 minutes (default 360);
  member-count presets are 16/32/64/128 (default 64). If a terrain-wind
  solve is in play, its 25-frame series imposes a *hard* coverage ceiling —
  `horizonPresetAvailability` disables presets beyond that coverage
  *before* the run starts, so a worker never discovers the limit mid-flight.
- **Aggregation**: per cell, `probabilityCounts[cell]` is the integer count
  of members where that cell ever ignited (rendered as a fraction of N).
  Below a support threshold (`ceil(0.1 * N)` members must have ignited that
  cell), arrival-time quantiles are masked — showing a quantile from 2 of 64
  members would be misleadingly precise. At/above threshold, arrival p10/
  p50/p90 are computed by **nearest-rank** (no interpolation) over that
  cell's sorted arrival ticks. Nearest-rank + fixed member-index iteration
  order together guarantee the aggregate buffers are byte-identical
  regardless of worker count or completion order — proven by hashing all
  four aggregate buffers into the ensemble manifest and comparing on replay.

### 3.10 Calibration subsystem

`src/engine/calibration/` is an **offline, human-supervised** parameter
fitting pipeline — it does not run in the browser and does not silently
change production defaults.

- **Schema** (`schema.ts`): exactly 5 calibratable scalars — `spreadScale`
  (bounds [0.5, 2], searched log-scale, literature default 1) and one
  `factorWeight:*` per `wind`/`slope`/`fuel`/`moisture` (bounds [0,1],
  default 0.5). Every literature-cited physics constant (Rothermel, Byram,
  Van Wagner, Albini) is explicitly *excluded* and fixed
  (`CALIBRATION_FIXED_CONSTANTS`) — this schema tunes the CA's scale/blend
  knobs, never the equations themselves. `maxSpreadProb` is also explicitly
  excluded: it's documented as a CFL-style front-speed *guard*, not a fit
  target.
- **Honest self-documentation of a dead extension seam.** The schema file's
  own header comment states plainly: production always constructs the
  engine with `factors: []` (`store.ts:348`, and independently in
  `ensemble/member.ts:30` and `validation/replay.ts:52`), so **no
  `SpreadFactor` is registered anywhere in this codebase today** — wind,
  slope, fuel, and moisture already flow into Rothermel directly, never
  through the (empty) `FactorRegistry`. The four `factorWeight:*` parameters
  are declared anyway, "so the schema, the adoption machinery, and the
  provenance badges are ready the moment a real factor is registered," and
  the objective function (`objective.ts`) is honest about this: it caches
  replay results only by `spreadScale`, because a `factorWeight` change
  provably cannot alter simulation output — it only moves the L2 regularization
  penalty.
- **Objective**: `(1 - macroIoU) + macroBoundaryDistance/cellSizeM +
  meanIntervalExceedance/tickMinutes + (1 - withinIntervalFraction) + L2Penalty`,
  computed by replaying the single committed training fixture (Hirz 2018)
  headlessly at a candidate `spreadScale`.
- **Optimizer**: a deterministic, seeded (fixed seed `20180809`) coordinate
  pattern search (Hooke–Jeeves style) over normalized [0,1] parameter space
  — try `+step`, then `-step`, per coordinate in a seeded-shuffle order;
  accept only strict improvements; shrink step on a sweep with no
  improvement; stop on `maxSweeps` or a step-size floor. No gradients, no
  stochasticity in the objective itself — reproducible run-to-run.
- **Adoption gate** (`adoptionGate.ts`): a candidate is adoptable only if
  *every* one of the four held-out metrics is non-regressing (IoU floor and
  within-interval floor must not decrease; boundary and arrival-exceedance
  ceilings must not increase) **and** at least one metric strictly improves.
  This evaluation runs once, offline, against the *held-out* fixture (never
  the training fixture) via `scripts/seedCalibrationAdoption.ts`, which
  prints evidence for a human to review — it does not auto-commit anything.
- **Current production state**: `ADOPTED_CALIBRATION_MANIFEST` is `null`
  (`adoptedManifest.ts`) — no calibration candidate has been adopted yet.
  Every default in the running app today is the literature value, badged
  `LITERATURE` in the UI provenance system, not `FITTED`.

### 3.11 Validation / benchmark subsystem

`npm run validate` replays two **byte-pinned** historical fires (Hirz 2018
training, Delta 2018-CASHF-001444 held-out) entirely offline through the
*ordinary* `SimulationEngine` (same code path as a live run — no
special-cased "benchmark mode" physics) and scores the held-out replay
against a committed regression ratchet.

- **Fixtures**: pre-fire LF2016 fuel rasters, byte-pinned Wayback-Machine
  captures of the (now-decommissioned) USGS GeoMAC per-timestamp perimeter
  archive — public domain, license evidence committed byte-exact in
  `__fixtures__/historical/evidence/`. `scripts/historicalFixtures.ts`
  re-verifies every derived/raw/observed file's SHA-256 before scoring —
  the benchmark cannot silently run against drifted fixtures.
- **Replay mechanics**: `runHeadlessReplay` constructs a `SimulationEngine`
  with pinned providers copying the exact fixture arrays, `factors: []`,
  spotting disabled, ignites the manifest's ignition cell, and steps until
  each observed timestamp aligns *exactly* to an integer tick (fractional
  alignment throws — the fixture's tick cadence must divide its observation
  timestamps evenly).
- **Metrics** (`validation/metrics.ts`): cell-count IoU between predicted
  and observed burned extent; symmetric mean nearest-neighbor Euclidean
  distance between "boundary cells" (burned cells touching an unburned
  cardinal neighbor or the grid edge) in both directions, scaled to meters;
  and **interval-censored arrival timing** — for each newly-observed-burned
  cell between two observation timestamps, a predicted arrival is scored
  against the *interval* it should have arrived in (0 error if inside, else
  distance in minutes to the nearest interval bound), with a missing
  ("never ignited within horizon") prediction scored against the horizon
  itself, not silently excluded.
- **Ratchet is tighten-only.** `proposeTightenedHeldOutRatchet` forbids
  lowering an IoU/within-interval floor or raising a boundary/arrival
  ceiling versus the currently committed baseline, and requires the pinned
  fixture hashes to stay unchanged — it is structurally impossible to loosen
  the benchmark to make a regression look like a pass. Every bound is
  checked *independently*; there is deliberately no composite score, so one
  metric can't compensate for another regressing.
- **Current committed held-out numbers** (`ratchet.json`, seeded
  2026-07-16): macro IoU floor **0.010147**, boundary-distance ceiling
  **3675.71 m**, arrival mean-interval-exceedance ceiling **455.07 min**,
  within-interval-fraction floor **0.009247**. Read that plainly: this is a
  *regression guard*, not an accuracy claim, and the model card says so
  explicitly — but the absolute numbers are worth internalizing before
  trusting this tool for anything: on its own one held-out historical fire,
  measured cell-overlap with the true burned extent is currently on the
  order of ~1%. See §6.

### 3.12 Run manifest and reproducibility

Every published generation gets a canonical `RunManifest`
(`data/runManifest.ts`) binding every provider's id/version/request-time/
valid-time/coverage/resolution, the full normalized weather timeline, and
(if solved) the terrain-wind series — built only after `ready`,
`spottingReady`, and `crownReady.catch()` all settle. Manifests are
canonicalized (key-order-independent JSON) before hashing, so two logically
identical manifests always hash identically regardless of property
insertion order. **Export** (`exportRunBundle`) writes a deterministic
stored ZIP: `manifest.json` first, then every raw artifact the manifest
references, each with its own SHA-256 and length recorded. **Import**
(`importRunBundle`) validates the ZIP's central directory and manifest
layout before trusting any entry body, re-parses the manifest through the
identical strict schema every manifest goes through, and replays with
`inputProfile: 'imported-replay'` — entirely network-isolated. `ENGINE_IDENTITY`
(`name`/`version`/`modelVersion`) is checked *exactly*: a bundle exported by
a different `modelVersion` is refused outright, never silently reinterpreted
under current physics.

---

## 4. The science

Every equation below is quoted or directly derived from the implementation,
not from the papers' abstracts — cross-check against `src/engine/rothermel.ts`,
`crown.ts`, `spotting.ts`, `data/nelson.ts`, `data/windField.ts`.

### 4.1 The cellular-automaton probability model

The CA layer converts a physical spread *rate* (meters/minute, from
Rothermel) into a per-tick *ignition probability* for one directed
source→neighbor pair:

```
p = min( spreadScale · minutesPerTick · R · F / (distM · CA_GEOMETRY_FACTOR), maxSpreadProb )
```

where `R` is the directional Rothermel spread rate (§4.2), `F` is the
product of every enabled `SpreadFactor`'s multiplier (currently always
`F ≡ 1` — no factor is registered in production, §6), `distM` is that
neighbor's actual distance (cardinal = `cellSizeM`, diagonal = `√2·cellSizeM`),
and:

- **`minutesPerTick = cellSizeM / REFERENCE_CELL_M`** (`REFERENCE_CELL_M =
  62.5`) — this is a **resolution-invariance** device: at the reference
  62.5 m cell size, one tick represents one simulated minute; at any other
  grid resolution, tick duration scales proportionally, so a fire's
  simulated real-world spread rate doesn't secretly depend on how coarsely
  you gridded the map.
- **`maxSpreadProb = 0.9`** — a CFL-style speed cap on the front (never a
  calibration target, §3.10): no single tick may propagate with more than
  90% per-pair ignition probability, bounding the fastest representable
  front speed independent of how large `R` gets.
- **`CA_GEOMETRY_FACTOR = 1 + √2 ≈ 2.4142`** — this is the single most
  interesting *non-physical* correction in the model, and it's worth
  understanding exactly why it exists. In an 8-neighborhood CA, a frontier
  cell downstream of the fire is attacked not just by its one forward
  cardinal neighbor but *also* by its two forward-diagonal neighbors, each
  of which is `√2×` farther away but contributes roughly `1/√2` the
  per-meter hazard of the cardinal cell. Three independent proposers firing
  at (approximately) the calibrated pair-rate would jointly advance the
  front `(1 + 2/√2) = (1+√2)×` faster than a single calibrated pair-rate
  intends. Dividing every pairwise probability by `1+√2` corrects for this
  union-of-attackers effect. This is explicitly a **CA-geometry correction**,
  documented as such in the code — not a Rothermel term, not physically
  motivated beyond "8-neighbor grids overcount diagonal attackers."

### 4.2 Rothermel (1972) surface fire spread

Full USDA Forest Service Research Paper INT-115 model, with Albini (1976)
FIREMOD weighting corrections, on the Scott & Burgan (2005) FBFM40 40-model
fuel catalog (RMRS-GTR-153 Table 8 loads/SAV/depth, `COMPACT_FUEL_BEDS` in
`rothermel.ts:124-166`). There is no simplified/factorized substitute path —
every spread evaluation goes through the full equation set below.

**Reaction intensity and no-wind/no-slope base rate:**

```
IR = Γ′ · w_n · h · η_M · η_s            (Btu ft⁻² min⁻¹)
R0 = IR · ξ / (ρ_b · ε · Q_ig)           (ft min⁻¹)
```

In code (`rothermelSpreadRateMPerMin`, `rothermel.ts:279-341`), this is
computed per-direction from precomputed fuel-bed constants
(`prepareFuelBed`, `rothermel.ts:177-249`), which itself derives the
Rothermel/Albini surface-area weighting (`f1h`/`f10h`/`f100h`/`fDeadHerb`,
same-size-class weighting `g*`), the optimum packing ratio
`βop = 3.348·σ′^-0.8189`, maximum reaction velocity, and the propagating
flux ratio `ξ = exp((0.792+0.681√σ′)(β+0.1)) / (192+0.2595σ′)` — all exactly
as published, no approximation.

**Moisture damping** (`fuelMoistureDamping`, dead and live computed
separately, `rothermel.ts:295-306`): dead-fuel moisture is weighted across
the 1 h/10 h/100 h classes by their surface-area fractions; **live fuel
extinction moisture is dynamically computed** from the dead:live loading
ratio (`liveExtinction = max(deadExtinction, 2.9·(deadLoadingFactor/liveLoadingFactor)·(1 − moistureFactor/deadExtinction) − 0.226)`),
per Albini's correction — not a fixed constant. Live herbaceous and live
woody moisture are themselves fixed at Scott & Burgan's documented 90%
benchmark (dynamic curing is not wired to a live data source yet — noted as
a real gap in §6).

**Wind and slope coefficients**, combined *vectorially* (not just along the
wind axis) so the elliptical fire front is evaluated toward the actual
spread direction for each of the 8 neighbors:

```
φ_w = C · U^B · (β/β_op)^(−E)                 (dimensionless wind coefficient)
φ_s = 5.275 · β^(−0.3) · (tanφ)²              (dimensionless slope coefficient)
φ_E = φ_w·windTowardE + φ_s·slopeTowardE
φ_N = φ_w·windTowardN + φ_s·slopeTowardN
```

Wind speed entering `φ_w` is **midflame wind**, converted from the public
10 m input via Albini & Baughman (1979) (`midflameWindSpeedMps`,
`rothermel.ts:262-265`), using a fuel-model-specific wind-adjustment factor
derived from fuel-bed depth (`0.87·1.83/ln((20+0.36·depthFt)/(0.13·depthFt))`).

**Effective-wind ceiling** (`rothermel.ts:322-331`): the combined wind/slope
vector magnitude is capped so its equivalent wind speed never exceeds
`0.9 · IR` — Rothermel's own documented ceiling — *before* the
length-to-width/eccentricity correction, by rescaling the vector (not just
clamping the scalar) so direction is preserved.

**Directional correction** (elliptical fire shape, `rothermel.ts:332-340`):
```
maxRos = R0 · (1 + |φ|)
lengthToWidth = 1 + 0.25 · effectiveWindMph
eccentricity = √(L²−1) / L
R(θ) = maxRos · (1 − e) / (1 − e·cos θ)
```
where `θ` is the angle between the resultant wind/slope vector and the
specific neighbor direction being evaluated — every one of the 8 neighbors
gets its own correctly-off-axis spread rate, not a single scalar applied
uniformly.

Units: the entire fuel catalog and internal arithmetic are **US customary**
(ft, lb, Btu, min) — matching the original 1972 paper exactly —
and `rothermel.ts` is the sole SI↔US conversion boundary; every *public*
function takes/returns SI (m/min spread rate, m/s wind, °C, % dry-mass
moisture).

### 4.3 Byram fireline intensity

```
I = H · w · R
```
Heat yield per unit mass of fuel consumed (`H`) times net fuel consumed per
unit area (`w`, moisture-damped) times spread rate (`R`) —
`byramFirelineIntensityMWPerM` (`rothermel.ts:383-394`) computes this
allocation-free from the *same* moisture-damped heat term the spread-rate
calculation already produced, so intensity and spread rate can never
silently disagree for the same cell state. Units: MW/m, explicitly converted
to Van Wagner's kW/m via a named constant (`MW_PER_M_TO_KW_PER_M = 1000`,
`crown.ts:12`) rather than an implicit unit assumption. A separate
Byram (1959) flame-length relation is also implemented:
`L(m) = 0.0775 · I(kW/m)^0.46`.

### 4.4 Van Wagner (1977) crown-fire initiation

```
Icrit(kW/m) = (0.010 · CBH_m)^1.5
```
`vanWagnerCriticalIntensityKWPerM` (`crown.ts:47-50`) — critical fireline
intensity above which a surface fire transitions into the canopy, as a
function of canopy base height alone. Every currently-burning source cell
is re-evaluated every tick (`classifyCrownInitiationInto`, `crown.ts:65-92`)
against its own Byram intensity, and classified as
`surface-only | crown-initiated | canopy-data-unavailable | rejected`, with
the result pushed into a 4,096-slot typed ring buffer for UI/audit
inspection.

**This is initiation-only, and it changes nothing about simulated fire
behavior.** The frozen constant string in the code is
`INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL` — there is no active or
passive crown-spread physics, no canopy fuel consumption, no feedback path
back into the surface Rothermel calculation. A cell classified
"crown-initiated" still spreads to its neighbors at exactly the same
surface-fire rate as a "surface-only" cell. See §6 for why this is arguably
the single most consequential physics gap for the tool's stated purpose.

Canopy base height itself comes from a knowingly mismatched vintage —
LF2022 CBH evaluated against LF2024 fuel/vegetation — disclosed verbatim as
`MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION`.

### 4.5 Nelson/NFDRS4 dead-fuel moisture

`src/engine/data/nelson.ts` is a **literal, deterministic port** of the
FireLab NFDRS4 reference C++ implementation
(`deadfuelmoisture.cpp`, commit `c6368b0f317fff33ab5358b95078919fa25d5550`),
Nelson (2000) as modified by Bevins (2005) — the code even preserves the
original terse variable names (`AP`, `PR`, `SC`, `SMV`, `ST`, `WL`, `SRF`,
`WSF`, `HFS`, `HRD`, `HRN`, `SIR`, `SCR`, `AKS`) to keep it auditable against
the source. Two `DeadFuelStick` instances (1-hour: radius 0.2, adsorption
rate 0.462252733; 10-hour: radius 0.64, adsorption rate 0.079548303) are
each conditioned through a **72-hour hourly weather lookback**
(temperature, RH, precipitation, shortwave radiation), stepping a state
machine with six explicit named regimes: adsorption, desorption,
condensation, evaporation, rainfall, stagnation — seeded from a first-hour
equilibrium-moisture initialization
(`equilibriumMoisturePct`, NFDRS4's sorption isotherm:
`100 · c1 · (−ln(1−RH))^c2` where `c1, c2` are linear functions of surface
temperature). Output is clamped to physically sane ranges (0–85% for 1 h,
0–60% for 10 h) and feeds the Rothermel path directly as typed
percent-dry-mass values — there is no untyped/ad-hoc moisture representation
anywhere in the hot path. 100-hour moisture comes straight from gridMET
(no Nelson conditioning applied to it).

### 4.6 Mass-consistent 3-D terrain wind

`src/engine/data/windField.ts` implements a **Sherman/Forthofer-style
weighted-minimum-norm mass-consistent diagnostic wind solve** on a
terrain-following σ (sigma) mesh — the same family of method used by
WindNinja-class tools, though this is a clean-room implementation, not a
port. The pipeline:

1. **Boundary conditions**: NOAA NBM (~2.5 km) forecast winds are bilinearly
   mapped onto every σ level of the mesh; where surface roughness/
   displacement data exists, a log-wind-profile correction is applied using
   the site's derived `z0`/displacement/friction velocity. Vertical velocity
   is derived from terrain no-penetration at the surface, tapering to zero
   at the mesh top.
2. **Surface roughness parameterization**, per land cover:
   - **Forest canopy** — Raupach (1994) drag-partition roughness, as
     implemented by Floors et al. (Eqs. 5–8):
     `a = √(2·c_d1·λ)`, `b = (1−e^−a)/a`, `d/h = 1−b`,
     `γ = min(√(C_S + C_R·λ), γ_max)`, `z0/h = b·e^(−κ/γ − Ψ_h)`,
     with frontal area index `λ = LAI/2`. (`RAUPACH_CD1=7.5`, `RAUPACH_CS=0.003`,
     `RAUPACH_CR=0.3`, `RAUPACH_GAMMA_MAX=0.3`, `RAUPACH_PSI_H=0.193`,
     `windField.ts:91-110`.)
   - **Non-forest** — a fixed lookup table per class (shrub 0.05 m, grass
     0.03 m, crop 0.1 m, urban 1 m, snow 0.001 m, bare 0.01 m; Floors et al.
     2021).
   - **Open water** — the Charnock (1955) relation, iterated to convergence
     (`solveCharnock`, `windField.ts:117-122`), explicitly labeled
     `Charnock-1955-inland-water-approximation` since Charnock is strictly a
     neutral open-ocean wave-roughness relation, not validated for small
     inland water bodies.
3. **Continuity enforcement**: a 7-point sparse Poisson system for the
   continuity Lagrange multiplier —
   diagonal `4·w_h/dx² + 2·w_v/dz²`, four horizontal off-diagonals
   `−w_h/dx²`, two vertical off-diagonals `−w_v/dz²` — solved by
   **deterministic diagonally-preconditioned conjugate gradients** (default
   iteration cap 120, tolerance `1e-5`), residual checked in L∞ norm. The
   weighted gradient correction applied afterward is the *minimum-norm*
   velocity change that satisfies discrete continuity `D(u,v,w)=0` at every
   cell — "mass-consistent," not a physically resolved momentum equation.
4. **10 m diagnostic output**: the solved field is sampled at
   `σ = min(1, 10/topHeight)` and published as the *only* wind field the
   engine ever uses — raw NBM boundary wind is comparison-only, never
   substituted in for the solved field.

The disclosure baked into the code and surfaced in every run manifest is
worth quoting exactly: *"NBM ~2.5 km boundary gradients; solved 10 m
diagnostic output, not a 30 m observation or forecast; mass-consistent, not
CFD/eddy accurate."* This solver captures terrain channeling/blocking that a
uniform grid-wide wind vector cannot, but it is explicitly not a
turbulence-resolving CFD solve — no eddies, no flow separation downstream of
sharp terrain features.

### 4.7 Albini/RandomFront ember spotting

Research-only, off by default, evaluated strictly *after* and separate from
local Rothermel spread (a frozen-frontier phase, §3.3 Phase 3). Three
distinct literature sources are stacked, and the code discloses each
approximation explicitly:

- **Emission rate**: Wickramasinghe, Khan & Moinuddin (2022) — 3.22
  firebrand pieces per MW·s for Douglas-fir, driving a **deterministic**
  Poisson emission count (`samplePoisson`, `spotting.ts:62-88` — Knuth's
  product method for λ<30, Hörmann's PTRS transformed rejection for λ≥30,
  both seeded from the isolated ember RNG stream).
- **Transport**: Trucchia et al. (2019) RandomFront 2.3, Eqs. (5)–(12) —
  landing distance sampled from a **conditional lognormal**
  (`sampleConditionalRandomFrontDistanceM`, inverse-CDF sampling with a
  hand-implemented `normalCdf`/`inverseNormal` — Zelen & Severo / Acklam-style
  rational approximations, no external stats library), truncated to a
  maximum distance derived from Albini (1983) Eqs. (2)–(4), (7)–(8).
- **Firebrand geometry**: Manzello, Maranghides & Mell (2007) measured a
  4 mm mean firebrand diameter for predominantly *cylindrical* brands;
  RandomFront's own spherical 2 mm radius approximation is disclosed
  verbatim as `RESEARCH-ONLY · SPHERICAL-PROXY` — an acknowledged geometric
  mismatch baked into the upstream RandomFront model itself, not introduced
  by this port.

**Landing eligibility** is gated by LANDFIRE EVT at
`GROUP-LEVEL ELIGIBILITY` — a fixed, versioned table of Douglas-fir-dominant
EVT classes (`DOUGLAS_FIR_EVT_ELIGIBILITY`), not per-tree species data.
**Fuel-model selection** for the Albini transport parameters requires an
explicit FBFM40→Albini approximation (`approximateAlbiniSurfaceFuelModelForFbfm40`)
because Albini (1983) and Scott & Burgan (2005) simply don't publish a
crosswalk between their two catalogs — disclosed as
`FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION`.
Every rejected ember candidate is recorded with a **typed reason code**
(`uncalibrated-source`, `no-usable-wind`, `albini-outside-domain`,
`outside-grid`, `unreceptive-target`, `landing-gate-rejected`, …) into a
4,096-slot ring buffer — nothing about the spotting phase is a silent
no-op, every rejection is auditable.

### 4.8 The risk index (explicitly not physics)

```ts
export function computeRiskScore(env: EnvironmentState): number {
  const wind = Math.min(env.windSpeedMps / 25, 1);
  const dryness = 1 - Math.min(Math.max(env.relHumidityPct, 0), 100) / 100;
  const heat = Math.min(Math.max((env.airTempC - 5) / 35, 0), 1);
  return Math.round(100 * (0.45 * wind + 0.35 * dryness + 0.2 * heat));
}
```
`src/engine/risk.ts:17-22`. This is the entire "convergence risk chip" the
UI displays — a linear blend of three normalized 0–1 drivers with fixed,
hand-picked weights (0.45/0.35/0.2). The module's own doc comment is
unambiguous: *"a HEURISTIC composite of the currently active environmental
drivers... It is NOT an official fire danger rating; once NWS / gridMET
feeds are wired this should be calibrated against NFDRS outputs."* It has no
calibration target today and does not feed back into spread physics at all
— it's read-only UI decoration, and the codebase is honest about that.

---

## 5. Data sources

| Source | Status | License | Freshness | Coverage |
|---|---|---|---|---|
| Open-Meteo Forecast API | wired | CC-BY-4.0 | resolved per tick | Global, snapped to nearest model cell |
| USGS 3DEP Elevation | wired | Public domain (US Gov) | static per generation | CONUS best-available DEM, strict 100% target |
| LANDFIRE LF2024 FBFM40 | wired | Public domain (US Gov) | static (LF2024) | CONUS, 30 m |
| LANDFIRE LF2024 EVT | wired | Public domain (US Gov) | static (LF2024) | CONUS, 30 m |
| LANDFIRE LF2022 CBH | wired (mixed vintage) | Public domain (US Gov) | static (LF2022, older than paired fuel) | CONUS, 30 m |
| gridMET 100 h moisture | wired | CC0 (UC Merced) | `VERIFIED ≤48h` default, opt-in `DEGRADED ≤72h` | CONUS, ~4 km |
| NASA FIRMS (VIIRS) | wired, file-import only | US Gov (public-domain posture) | operator-supplied CSV | whatever the CSV covers |
| NOAA / NWS API | **planned, not wired** | expected public domain | n/a | n/a |

The `nws` gap is the one concrete "planned but not delivered" item in the
catalog — it's what the risk-index heuristic (§4.8) is explicitly waiting on
for calibration.

---

## 6. What I would improve

Ranked roughly by impact. Several of these are already disclosed as known
limits in the model card or the codebase's own comments — I'm not claiming
to have discovered them, but I'm restating the ones that matter most
plainly, plus a few things I found independently while reading the code that
aren't called out anywhere in the docs.

**1. Crown fire is diagnostic-only — this is the biggest gap between the
tool and real extreme-fire behavior.** Van Wagner initiation is fully
implemented and correctly wired to Byram intensity, but a cell classified
`crown-initiated` still spreads at exactly the same surface-fire rate as
"surface-only." In reality, crown fire is what drives the fastest, most
destructive wildfire growth (the Camp Fire, Marshall Fire, and most
catastrophic recent US wildfires were crown-fire-dominated runs). Combined
with ember spotting being off by default and research-only, this means the
CA's headline growth rate is structurally a *surface-fire-only* growth rate
— it will systematically underpredict spread rate and footprint in exactly
the conditions (dense timber, high wind, low canopy base height) where real
fires diverge most from surface behavior. This is honestly disclosed
(`INITIATION DIAGNOSTIC ONLY`), but it's worth being blunt about the
practical consequence: **don't use this tool's raw footprint/timing output
to make a life-safety call in timber-heavy terrain without accounting for
crown-fire underprediction.** The natural next step — the codebase's own
improvements board already flagged this (idea I10/P7, promoted, and this
diagnostic layer is exactly what got built as the first half) — is a
*coupled* active/passive crown-spread state with its own ROS model (e.g.
Van Wagner's crown ROS or Rothermel's crown-fuel variant) and explicit
feedback into the surface calculation.

**2. The `SpreadFactor` extension point is fully dead code in production,
and the calibration schema is honest about paying for it anyway.** Grepping
confirms `factors: []` is hardcoded in three independent places —
`store.ts:348` (every live/replay generation), `ensemble/member.ts:30`
(every ensemble member), `validation/replay.ts:52` (every benchmark
replay) — and `factors.ts`'s own docstring plus `schema.ts`'s header comment
both state plainly that no `wind`/`slope`/`fuel`/`moisture` factor is
registered anywhere. The calibration schema still declares 4
`factorWeight:*` parameters that the optimizer is structurally incapable of
making any simulation-affecting move on (`objective.ts` caches by
`spreadScale` alone for exactly this reason) — they can only move an L2
penalty toward their own literature default. This is disclosed and honest,
not a bug, but it's real accumulated complexity — a whole registry class
(`FactorRegistry`), a whole context object (`InfluenceContext`), a whole
calibration-schema branch, and provenance-badge machinery, all exercising a
seam that has never had a real registrant. I'd either (a) implement one real
factor end-to-end — the docstring's own worked example, a road/firebreak
mask from OpenStreetMap data, would be a natural, low-risk first case — to
prove the seam and make those 4 calibration parameters mean something, or
(b) if that's not planned soon, drop the 4 `factorWeight:*` parameters from
the schema until a real factor exists, since right now they add optimizer
surface area and sensitivity-table rows that can never report anything but
"boundary-insensitive."

**3. `providers.windField` is never disposed.** `SimulationEngine.dispose()`
(`engine.ts:349-357`) calls `dispose?.()` on elevation, fuel,
deadFuelMoisture, spottingEligibility, and crown — but not `windField`,
even though `windField` is declared as an ordinary optional `LayerProvider`
in the same `ProviderSet` interface, and the provider abstraction's whole
point (per its own doc comments) is to let abortable in-flight work be torn
down when a generation is discarded. In practice `preparedWindFieldProvider`
routes its expensive work through the wind worker (§3.8), which does
terminate its own worker on completion/error, so this is unlikely to leak a
real OS resource today — but it's a real inconsistency with the documented
contract, and the next provider that *does* hold disposable state (an open
`AbortController`, a retained large buffer) will silently stop being cleaned
up on generation replacement. One-line fix: add
`this.providers.windField?.dispose?.();` to `dispose()`, and add a
regression test asserting it's called (the existing tests already prove the
other four are called — this one has no such test).

**4. `store.ts` is a 1,276-line, 92 KB single file carrying ~12 largely
independent concerns** (playback, weather, calibration provenance,
generation lifecycle, moisture-profile persistence, run-archive export/
import, spotting/crown surfacing, ensemble, detections). The
module-private-generation pattern inside it is genuinely good design — it's
*why* the grid isn't a React-diffing liability — but the file itself has
become the one place every future feature has to be threaded through, and
its size makes "does this change interact with generation-swap timing"
something you can only answer by reading hundreds of surrounding lines.
Zustand supports slice composition (multiple `StateCreator`s combined into
one store) specifically for this; splitting into
`createPlaybackSlice`/`createEnsembleSlice`/`createDetectionsSlice`/
`createArchiveSlice`/etc. sharing the same underlying `get`/`set` would
preserve the current single-store ergonomics for components while making
each concern independently readable and testable. This is a maintainability
call, not a correctness one — I found no bug caused by the file's size, just
real cost to future changes.

**5. Live acquisition has no spatial tile cache, so nearby regenerations
re-fetch large rasters from scratch.** Every parameter change that forces a
fresh live generation (a new grid seed, a new bbox via "capture view area,"
enabling terrain wind) re-issues full USGS 3DEP / LANDFIRE FBFM40 / LANDFIRE
EVT ImageServer exports — each up to 2048×2048 pixels — even when the new
bbox substantially overlaps the previous one. There's exact-replay caching
(IndexedDB moisture snapshots, complete profiles) but no *approximate*
spatial cache keyed by bbox+resolution for the terrain/fuel rasters
themselves. For an interactive tool where a user is expected to nudge the
map and re-run repeatedly, this is a real, user-visible latency cost that a
simple LRU tile cache (even an in-memory one, keyed by rounded bbox +
provider id + vintage) would substantially reduce.

**6. The historical-benchmark numbers are, in absolute terms, low — and
that's worth saying plainly rather than only in ratchet-speak.** The
committed held-out macro IoU floor is `0.010147` — about 1% cell-overlap
between predicted and observed burned extent, on the one fire this repo
currently validates against. The model card is careful and correct to frame
this as "a regression gate, not an accuracy claim... an honest v1 statement
of model skill on one narrow benchmark," and the ratchet's tighten-only
design is a genuinely good piece of engineering discipline. But a reader
skimming for "does this thing reproduce real fires" should hear directly:
today, on its own single held-out validation fire, it does not reproduce the
observed perimeter well in absolute terms. The calibration pipeline (§3.10)
exists and is sound, but it's currently fit to n=1 training fire with no
cross-validation, and no candidate has been adopted into production defaults
(`ADOPTED_CALIBRATION_MANIFEST` is `null`). The highest-leverage next step
for scientific credibility specifically is: more training/held-out fire
pairs (ideally across fuel types beyond the current Northern-California
Douglas-fir-only scope), and an actual adopted calibration once the
crown-spread gap above is closed enough that calibrating `spreadScale` alone
isn't compensating for a missing physics regime.

**7. `EnvironmentPanel` lets the operator move a "temperature" slider that
provably does nothing to the simulated fire.** `envEffects.ts`'s
compile-time-checked effect table is honest about this and the UI does
label risk-only controls distinctly from spread-affecting ones — I checked
and this is in fact handled correctly (`ENV_FIELD_EFFECTS` + badge
rendering). I'm noting it here only because it's a good example of a
control whose only consumer is the *heuristic, uncalibrated* risk chip
(§4.8) — once temperature actually needs to matter (e.g., a live curing
model or a temperature-sensitive moisture term), the badge-driven honesty
mechanism already in place is the right pattern to extend, not replace.

**8. Minor: the CA is still an 8-neighbor grid, which has known
grid-orientation bias.** The `CA_GEOMETRY_FACTOR` correction (§4.1) fixes
the *rate* overcounting from diagonal neighbors, but an 8-neighbor CA still
has a well-documented literature bias toward fire fronts elongating along
grid-aligned or 45°-diagonal directions relative to the true (generally
non-aligned) wind/slope-driven ellipse, especially at coarse cell sizes.
This is a second-order effect relative to items 1–2 above, and a 16- or
32-neighbor (or hexagonal) grid is a much larger change for a probably
modest accuracy gain — I'd only prioritize it after the crown-fire and
calibration-fixture-count gaps, but it's worth being aware of as a residual
source of directional bias in any single realization.

What I would **not** change: the determinism/RNG-stream-separation design
(§3.4), the fail-closed/no-silent-fallback provider philosophy (§3.7), the
generation-lifecycle publication pattern (§3.5), and the tighten-only
ratchet (§3.11) are all unusually disciplined engineering for a research
tool, and I'd resist the temptation to "simplify" any of them for velocity.

---

## 7. How to verify any of this yourself

```
npm install
npm test                       # full Vitest suite (68 test files), includes docs.test.ts
                                # which asserts every frozen disclosure/citation string
                                # in docs/MODEL_CARD.md matches the module that owns it
npm run docs:tables -- --check # confirms the generated tables (fuel catalog, tuning
                                # defaults, engine identity, source catalog) are not stale
npm run validate                # replays Hirz (training) + Delta (held-out) fully offline,
                                # prints PASS/FAIL against the committed ratchet
npm run build                    # tsc --noEmit && vite build
npm run dev                       # local Vite dev server — click the map to ignite
npm run test:e2e                   # one real-browser Playwright smoke test (fire-layer.spec.ts)
```

---

## 8. Closing assessment

This is a genuinely well-engineered research simulator, not a toy. The
physics core (Rothermel/Byram/Van Wagner/Albini/Nelson) is implemented in
full, cited precisely, and unit-tested against the equations rather than
against fitted output. The determinism model is real and load-bearing —
export/import replay, ensemble seed separation, and the tighten-only
benchmark ratchet all depend on it and all actually hold. The engineering
discipline around data provenance (fail-closed providers, no silent synthetic
substitution, immutable raw-artifact bytes in every manifest) is well above
what's typical for a project at this stage. The honest self-disclosure
culture — "diagnostic-only," "research-only," "spherical-proxy," "n=1, no
cross-validation claim" — baked directly into frozen exported string
constants and enforced by a doc-drift test, is the single best thing about
this codebase, and it's the reason I can write a document this specific
about its limitations: the code tells you what it isn't, in its own words,
everywhere it matters.

The gap between what it is and what it would need to be for operational
wildfire-risk decisions is precisely the crown-fire-spread and
spot-fire-driven growth regimes (§6.1) — the two mechanisms responsible for
most of the fire behavior that actually kills people and destroys
structures in a modern wildland-urban-interface fire. Everything else on
the improvement list is either polish (workers/caching/file organization) or
a path to more scientific rigor (more calibration fixtures, a real
`SpreadFactor` implementation) rather than a correctness defect.
