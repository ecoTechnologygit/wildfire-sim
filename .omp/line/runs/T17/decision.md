# T17 decision log

## Scope delivered (first pass, commit 9c7181e)

1. **Ring versioning** (`crown.ts` CrownEventRing, `spotting.ts` EmberEventRing): each ring
   now carries a monotonic `version` counter bumped on `push`/`clear`, plus a `snapshot()`
   method that reuses the previously materialized array whenever the version hasn't
   changed since the last call. `store.ts`'s `publishState` and `onTick` now call
   `.snapshot()` instead of `.entries()`, giving zustand a stable array identity on
   quiet ticks and a fresh one exactly when ring content changed. `entries()` itself is
   untouched (still always-allocating) — existing tests that call `.entries()` directly
   keep their exact semantics.

2. **Instance-held InfluenceContext** (`engine.ts`): `step()` no longer allocates a new
   `{grid, env, tick, windTowardE, windTowardN}` object every call. A single `this.ctx`
   is constructed once and its mutable fields (`tick`, `windTowardE`, `windTowardN`) are
   overwritten at the top of every `step()`; `env` is a stable reference to the
   already-reused `this.localEnv`.

   **Critical, non-obvious finding — DO NOT "clean up"**: giving `ctx` an *enumerable*
   own data property (or even an *enumerable* getter) that resolves to `this.grid` — i.e.
   a second reachable path to the SimGrid's typed arrays from a long-lived object — reproducibly
   regressed specific vitest specs (`storeWeather.test.ts`, `storePortableImport.test.ts`) from
   ~400ms to 7-9s (consistently hitting the 5000ms test timeout), confirmed via
   `--trace-gc`: a sustained scavenge storm growing old-space from ~50MB to ~230MB.
   A raw, non-mocked, non-vitest benchmark (`node scripts/run.mjs`) of the exact same
   engine code showed **no** regression — this is a vitest/mock/module-transform-specific
   pathology, not a real V8 or production performance issue (isolated by bisection: any
   *enumerable* extra reference to `this.grid` held on any other instance field reproduces
   it; a small object — e.g. `this.localEnv` — held the same way does not; a *non-enumerable*
   accessor for `grid` does not). The shipped fix: `ctx.grid` is defined via
   `Object.defineProperty(this.ctx, 'grid', { get: () => this.grid })` with `enumerable`
   left at its default (`false`). This gives `ctx.grid` byte-identical read behavior to a
   stored property while avoiding whatever enumerable-property walk in this test toolchain
   was pathological. The continuation session's `ctxAndChangedCells.test.ts` asserts
   `ctx.grid === engine.grid` behaviorally (a synthetic factor observing it) WITHOUT
   touching the `defineProperty` mechanism itself — confirmed this remains correct.

3. **Ember RNG reuse** (`rng.ts` `MulberrySequence`, `engine.ts`): the per-source
   `mulberry32(seed)` closure allocated once per eligible spotting source per tick is
   replaced by one instance-held `MulberrySequence` (`reseed(seed)` + a stable bound
   `next: Rng` created once in its constructor). Byte-identical sequence per source, zero
   allocation.

4. **Changed-cells contract** (`engine.ts`): `ignitedCells` (backed by `proposalTargets`)
   and `retiredCells` (`retiredCellsBuf`, pushed inside the commit loop) exposed as live
   views with the same "valid until next step()" contract as `burningCells`.

## Scope delivered (this continuation session)

### 5. Renderer redesign — what moved to the GPU, and what deliberately didn't

The card's Decided section says "the texture stops storing colors and stores per-cell
DATA texels." Read completely literally, this would also require moving
elevation/moisture/fire-outputs/fuel-tint compositing into the shader — but the
acceptance criteria only ever name **"burning/burned/fuel"** colors as the shader-computed
parity target, and `CellState = {Fuel: 0, Burning: 1, Burned: 2}` is an exact 3-way match
for that phrase. Cross-checked against `writeRasterCell`'s actual branch structure: for
`mode !== 'outputs'`, a `Burning` or `Burned` cell's color is **always** determined by
fire state alone, completely independent of `mode` — only a cell in the `Fuel` (unburned)
state falls through to mode-specific compositing (fuel tint / elevation copy / moisture /
transparent). "Burning/burned/fuel" in the acceptance criteria is the three `CellState`
values, not the four `DisplayMode` values.

**Decision**: the data-texel + in-shader-color pipeline applies when the display mode is
`'base'` — the actual "fire simulation" default view, and the ONLY mode T18's own test
suite ever constructs a `FireRasterLayer` with. `writeRasterCell` (the CPU compositor) is
**completely unchanged** — byte-for-byte — and non-`'base'` modes (fuel/elevation/moisture/
outputs) keep uploading its RGBA output exactly as before. This is not a scope-dodge: it
keeps `fireLayer.test.ts` (T6), `elevationLayer.test.ts`, `moistureLayer.test.ts` — none of
which construct a `'base'`-mode layer for their upload-path assertions except
`fireLayer.test.ts`'s dirty-band test, which uses `'moisture'` — green, **unchanged**, with
zero adaptation, because their mode never touches the new path. Confirmed by running them
unmodified: all green.

`FireRasterLayer` now runs two parallel representations, selected per-mode at paint/flush/
render time (`TexKind = 'data' | 'rgba'`), sharing the lifecycle scaffolding (setGrid,
invalidate, scheduleFlush, onAdd/onRemove, program cache — now keyed by `${variantName}:${kind}`).

### Texel format

`RG32I`, one texel per cell, uploaded/sampled via `texelFetch` (required for integer
textures — no filtering is legal on them, which was already true of the pre-existing
`NEAREST`-only sampling here). R = raw `ignitionTick` (Int32, exact — preserves `-1` and
any tick value, no encoding loss). G = packed metadata byte: `state` (bits 0-1),
`attribution` (bits 2-3), `crown` (bits 4-5) — all three source fields (`grid.state`,
`grid.ignitionAttribution`, `grid.crownClassification`) are already 0-3-valued per grid.ts,
so 2 bits each is exact and lossless. `encodeFireTexel`/`decodeFireTexel` are the pure,
allocating, tested round-trip pair; `writeFireTexelInto` is the hand-duplicated
allocation-free hot-path writer with the identical packing formula (kept separate
specifically so the hot path never allocates a tuple/object per cell — the "zero new
per-tick allocations" constraint).

**Inventory of `paintCell`'s inputs for the Burning/Burned path** (per the card's explicit
instruction to check for dropped signal): `grid.state`, `engine.tick` − `grid.ignitionTick`
(age), the deterministic per-index jitter hash (recomputable from the cell's linear index,
not stored), `grid.ignitionAttribution` (attribution-2/attribution-3 color overrides),
`grid.crownClassification` (CrownInitiated/Rejected color overrides). All five are
reproduced exactly; nothing beyond `ignitionTick`/`state`/`attribution`/`crown` needs to be
stored since the jitter is a pure function of texel position.

### Fragment shader

`FRAGMENT_SOURCE_DATA` is a hand-written GLSL port of `writeRasterCell`'s Burning/Burned
branch logic (same threshold structure, same attribution/crown overrides, same fixed
Burned tint). The **ramp constants specifically** (`EMBER_RAMP`, `AGE_BUCKETS`) are
generated into the shader source via `glslVec3Array`/`glslFloatArray`, interpolated
directly from the same `EMBER_RAMP`/`AGE_BUCKETS` arrays the CPU path uses — they cannot
drift, by construction, and `fireTexel.test.ts` asserts the generated substring is present
(a structural drift guard, not just a "trust me" comment). The surrounding branch logic
(not just the ramp) is verified against a JS mirror, `computeDataTexelColor` — exported,
exercised over a full battery of (tick, attribution, crown) combinations in
`fireTexel.test.ts`, asserted byte-identical to `writeRasterCell`'s CPU output for every
combination. This proves the **algorithm** is correct; real GPU execution of the actual
GLSL text is separately confirmed by `e2e/fire-layer.spec.ts` (Playwright/Chromium, real
WebGL2) — **run this session, PASSED** (see Verification below).

### `prevBurning` deletion — and a correctness gap it surfaced

Per the card, `prevBurning` (renderer-owned scan-and-copy of "last frontier") is deleted;
`tickUpdate` uses `engine.retiredCells`/`engine.ignitedCells` directly. Two real
correctness issues surfaced while wiring this up, both fixed at the engine level (neither
touches RNG/spread physics — see Constraints below):

1. **`engine.ignite()` (the manual/UI click-to-ignite path) never populated
   `ignitedCells`** (`proposalTargets`) — only the commit loop did. Production code
   (`store.ts`'s `igniteAtLngLat`) relies on `ignite()`'s internal `this.emit()` call
   synchronously firing `onTick` → `simEvents.emit('paint')` → `fireLayer.tickUpdate()`, so
   this was a **real regression**, not just a test-fixture inconvenience: a manually placed
   ignition would never get painted under the new ignitedCells-only design. Fixed:
   `ignite()` now also pushes onto `proposalTargets`. Safe because `proposalTargets` is
   unconditionally cleared at the top of every `step()` (before the empty-frontier early
   return), so a manual ignition can never leak into or corrupt a real commit-loop
   iteration — confirmed byte-identical by the full existing spread/spotting suite (which
   calls `ignite()` extensively) staying green unchanged.

2. **A still-burning cell's `crownClassification` is re-evaluated — and can change — every
   tick it remains in the frontier** (`engine.ts` Phase 2, `classifyCrownInitiationInto`
   runs unconditionally per frontier cell per tick, because Byram intensity depends on
   time-varying weather). The old CPU design repainted the *entire* current front every
   tick, so this was always picked up for free; an ignitedCells/retiredCells-only design
   would silently render a stale crown marker for as long as the cell kept burning (only
   self-correcting on burnout, via `retiredCells`). Fixed with a new engine-side
   `crownChangedCells` view (`crownChangedBuf`, cleared at the top of `step()`, pushed to
   only when `grid.crownClassification[from]` actually changes value) — `tickUpdate` now
   repaints `retiredCells ∪ ignitedCells ∪ crownChangedCells`, keeping uploads genuinely
   O(changes) (crown flips are rare — one classification per source, usually stable after
   the first evaluation) instead of O(frontier). This is bookkeeping on an already-
   deterministic diagnostic loop (no RNG, doesn't affect `grid.state`/spread outcomes,
   doesn't change `crownEvents` ring content) — confirmed byte-identical via
   `crownEngine.test.ts` and the full determinism suite staying green unchanged.

### Renderer efficiency

`stats.texelsUploaded` extends the existing dirty-band counters (`fullUploads`/
`bandUploads`/`bandRows`), incremented by the exact texel count of whichever upload path
ran. `fireLayerUpload.test.ts` proves the target invariant on a fixture where frontier
(120 burning cells across 3 rows) is far larger than the per-tick change (2 cells, 1 row):
a quiet tick (front unchanged) uploads **zero** texels — the shader animates the ramp from
`uTick` alone, at zero CPU/upload cost — and a 2-cell-change tick uploads exactly one row's
worth of texels (40), independent of the 120-cell frontier.

Continuous animation without continuous uploads required decoupling "trigger a repaint"
from "had something to upload": a new `frontActive` flag (true whenever `'base'`-mode
`burningCells.length > 0`) keeps `flush()`'s early-return from skipping the render trigger
on a genuinely-quiet tick, while the upload block itself only runs when there's actual
dirty content (`fullDirty || dirtyMaxRow >= 0`).

### Test adaptation (`fireLayerLifecycle.test.ts`, T18)

Every test that previously read `texImage2D`/`texSubImage2D`'s raw payload as
`writeRasterCell`-computed RGBA bytes now **decodes** the payload (now an `Int32Array` of
RG32I texels) via `decodeFireTexel` and cross-checks the result against **live
engine/grid state** (`sim.grid.state[i]`, `sim.grid.ignitionTick[i]`, etc.) — never a
hardcoded literal, never a GL-call-shape assumption. Every test's NAME, SCENARIO, and the
INVARIANT it proves is preserved:
- row-0-north orientation — now proven by decoding every texel and cross-checking against
  live grid state, plus the boundary-cell state check.
- full-repaint-on-invalidate/setGrid — same, full-grid decode-and-cross-check loop.
- burning-vs-burned family distinction — the old "alpha byte === 255" check (a property of
  the RGBA-color world that has no texel-level analogue: alpha is now shader-computed, not
  stored) is replaced by asserting the decoded `state` field, PLUS a genuinely stronger
  check: decoding both texels and running them through `computeDataTexelColor` (the
  verified shader-color mirror) to prove they render as visually distinct colors, not just
  distinct state codes.
- hidden-tab coalescing / exactly-one-flush-on-visible — untouched mechanics (no payload
  reading involved in most of these assertions); the final payload check is decode-based.
- WebGL resource cleanup — untouched (no payload assertions in these tests at all).

No test scenario was weakened or dropped; `fireLayerLifecycle.test.ts` is 12/12 green.

## Verification run this session

- `npx tsc --noEmit`: clean.
- `npx vitest run` (full suite): **71 files / 507 tests, all green** — includes the
  byte-identity/determinism suites (`spottingEngine.test.ts`, `crownEngine.test.ts`,
  unchanged pass), every pre-existing renderer test (`fireLayer.test.ts`,
  `elevationLayer.test.ts`, `moistureLayer.test.ts`, `fireOutputsLayer.test.ts`,
  unchanged pass), the adapted `fireLayerLifecycle.test.ts` (12/12), and four new files:
  `fireTexel.test.ts` (7), `fireLayerUpload.test.ts` (2), `ringVersioning.test.ts` (8),
  `ctxAndChangedCells.test.ts` (4).
- `npm run build` (tsc + vite build): clean.
- `npx playwright test e2e/fire-layer.spec.ts` (real Chromium, real WebGL2): **PASSED** —
  ignite→run→pan→captureViewArea→ignite-at-new-center all render correctly against the
  actual compiled `FRAGMENT_SOURCE_DATA` shader; confirms the redesign end-to-end
  independent of internal texture format, exactly as the card's own reasoning anticipated.
  (Playwright + Chromium were not present in this environment; installed
  `@playwright/test@1.61.1` via `npm install --no-save` — package.json/lockfile
  unchanged — Chromium browser binary was already cached locally.)

## Benchmark (scripts/benchmark.ts, `npm run benchmark`)

Evidence-only, NOT CI-gated (not in `.omp/line/config.json`'s gates). Large-front scenario:
300×300 grid (90,000 cells), a 5×5 ignition cluster near center, spotting enabled
(synthetic Douglas-fir-eligible EVT fixture), 2000 ticks, followed by 500 "idle re-reads"
of the crown/ember event rings with **no** further `step()` calls (simulating a paused sim
with a UI store still polling — the exact scenario ring versioning targets).

The script deliberately uses ONLY the engine's pre-T17-stable public surface
(`ignite`/`step`/`tick`/`burningCells`/`crownEvents`/`emberEvents`, feature-detecting
`.snapshot()` vs. falling back to `.entries()`) so the identical script runs against both
states. **Procedure**: `git checkout main -- src/engine/engine.ts src/engine/crown.ts
src/engine/spotting.ts src/state/store.ts` (temporarily reverting only those 4 files to
the pre-T17 `main` tip, commit `0c21e60`) → run → `git checkout HEAD --
<same files>` + reapply the continuation's engine.ts diff → run again. `npx tsc --noEmit`
+ full vitest suite reconfirmed green after restoring, both times.

| Metric (2 runs each) | BEFORE (`main`, pre-T17) | AFTER (this session, full T17) |
|---|---|---|
| ticks/s (2000-tick active-fire loop) | 421.5, 420.9 | 421.1, 421.5 |
| heap delta over the 2000-tick loop | **10.62 MB**, 4.74 MB | **3.93 MB**, ~1-2 MB (varies) |
| ring arrays materialized during 2000 active ticks | 4000 (every tick, both rings) | 4000 (every tick, both rings) |
| ring arrays materialized during 500 **idle** re-reads (no `step()`) | **1000** (`entries()` always allocates) | **0** (`snapshot()` reuses identity) |
| `ringSnapshotAvailable` | `false` (method doesn't exist pre-T17) | `true` |

**Honest reading**: raw `step()` throughput (ticks/s) is essentially **unchanged** —
Rothermel/neighbor-evaluation math dominates the per-tick wall-clock cost, not the
allocations T17 eliminated, and the card's own pitch already says as much ("the frontier
buffers, proposal arrays, and renderer diff buffer are already reusable"; the target was
never step()'s raw compute). During **continuous active burning**, `crownEvents.push()`
runs unconditionally for every frontier cell every tick (existing, untouched physics), so
the crown ring's version changes every tick regardless of T17 — `snapshot()` correctly
does NOT help there, and the numbers correctly show no difference. The measurable,
structural win is exactly where the card's own "Grounded reality" section said it was: the
**store's per-tick ring read** on a **quiet tick** (sim paused, UI still subscribed/
re-rendering) — pre-T17 `main` allocates 2 fresh arrays (up to thousands of event objects
each) on every such read with zero content change; this session's code allocates **zero**.
Heap-delta-over-the-active-loop is noisier (single-process V8 heap growth varies run to
run) but is directionally lower after (biggest observed AFTER sample: 3.93 MB vs. biggest
BEFORE sample: 10.62 MB), consistent with less garbage overall even though it isn't the
primary claim.

## Constraints honored

- Byte-identity: `spottingEngine.test.ts`/`crownEngine.test.ts` pass **unchanged** (not
  edited) after every change in this session, including the `ignite()`/`crownChangedBuf`
  additions — re-verified in the final full-suite run.
- Zero new per-tick allocations: `writeFireTexelInto` (hot path) never allocates; the
  tested `encodeFireTexel`/`decodeFireTexel` pair (which do allocate) are test/tooling-only,
  never called from `paintCell`.
- WebGL2 integer textures (`RG32I`/`RG_INTEGER`/`INT`) are in-spec, as the card notes.
- fireLayer's pre-existing ownership (projection quad, dirty-band upload, hidden-tab flush,
  program cache) all preserved — program cache is now keyed by `${variantName}:${kind}` to
  hold both the data and RGBA program variants simultaneously (needed the moment a user
  toggles display mode); everything else structurally unchanged.
- No spread-behavior or schema change; T7/scoring untouched.
