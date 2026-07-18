# T12 — Ensemble mode: deterministic members, P(spread) + arrival-time layers

status: queued · rework: 0 · created: 2026-07-18T17:29:03.484Z

## Spec

## Pitch

The product shows one stochastic realization; users cannot distinguish robust spread from seed luck. Add a dedicated Ensemble mode: run N deterministic members against one frozen input snapshot in Web Workers and render probability-of-spread and arrival-time statistics.

## Goal

A dedicated Ensemble mode, toggled from the StatusBar (Live | Ensemble). In-mode: map clicks place/remove tick-0 scenario ignition markers; an Ensemble bar (replacing the PlaybackBar slot) offers horizon presets {1h, 3h, 6h, 12h, 24h} (default 6h; steps beyond the frozen generation's weather coverage disabled with reason) and member-count presets {16, 32, 64, 128} (default 64). Run executes N deterministic members in Web Workers against the published generation's frozen normalized snapshot; when ALL members complete, two aggregate map layers render — P(ignited by horizon) and arrival-time quantiles (p10/p50/p90, support-masked) — switched via a segmented control, with the Legend describing the active layer. The run is exactly reproducible from a sibling EnsembleManifest. Outside the mode, the live single-member experience is byte-for-byte unchanged.

## Decided

- Run model: ON-DEMAND FROZEN SCENARIO, packaged as a distinct app mode. Enter mode → set up scenario → run → inspect aggregates → exit back to live view.
- Scenario shape: ALL ignitions at tick 0. Scenario = {ignition cells, horizon}. No ignition-timeline recording. Staged/timed ignitions are an explicit non-goal.
- Horizon unit: SIM-MINUTES, resolution-invariant. Converted once at run start: horizonTicks = ceil(horizonMinutes / minutesPerTick); manifest records BOTH values so replay never re-derives ambiguously.
- Horizon bounds: presets {1h, 3h, 6h, 12h, 24h}, default 6h; steps beyond the generation's weather coverage disabled at setup — coverage is never discovered mid-run by a worker throw.
- Member count: default N=64, presets {16, 32, 64, 128}. Recorded in manifest.
- Probability layer: P̂(cell) = #{members where ignitionTick[cell] ≠ -1} / N — P(ignited by horizon); burning-at-horizon counts. Aggregated as integer counts, divided only at render. Scenario ignition cells are 1 by construction; unburnable fuel is 0.
- Arrival layer: per-cell p10/p50/p90 of arrival time (ignitionTick × minutesPerTick), CONDITIONAL on ignition. Cells with support < ceil(0.10 × N) render probability but explicitly undefined (masked) arrival. Threshold recorded in manifest.
- Quantile method: nearest-rank on sorted integer arrival ticks; no interpolation; minutes conversion only at display. Order-independent and platform-exact by construction.
- Confidence bands / burned-area-vs-time envelope chart: CUT. Explicit non-goal (future idea; would add per-tick burnedCount to the member contract).
- Mode entry/exit: StatusBar toggle (Live | Ensemble). In-mode Ensemble bar hosts pickers, Run/Cancel, progress, layer switch, Exit. Rail panels stay read-only context. Live hotkeys Space/S/R suspended in-mode.
- Progress & cancel: 'k/N members' counter; Cancel discards all partial results. Aggregates render ONLY when all N complete — never an order-dependent intermediate.
- Manifest: sibling EnsembleManifest document {runManifestId, runManifestSha256, scenario (cells, horizonMinutes, horizonTicks), N, explicit member seed list + derivation rule id, support threshold, sha256 per aggregate buffer}. RunManifest v1 stays byte-untouched.
- Bundle: runBundle ZIP format untouched. EnsembleManifest is its own exportable JSON; reproduction = load the matching run bundle (existing flow), enter Ensemble mode, re-run from the manifest, validated by runManifestSha256 match. Carrying aggregate rasters in bundles is an explicit non-goal.
- Seed mechanism (consequence of the above): ADDITIVE, not breaking. Members share grid.seed (input/terrain identity — synthetic.ts untouched) and receive an optional sim-seed override that BOTH engine RNG paths (sequential `this.rng` and counter-based ember addressing) key off; when absent, streams derive exactly as today so live behavior and manifests are bit-identical.

## Acceptance criteria

- Seed identity split: changing the member sim seed leaves every normalized artifact hash unchanged; omitting the override reproduces today's live streams bit-for-bit (fixed-input seed separation test).
- Exact member replay: member i constructed standalone from the same snapshot with simSeed = memberSeed_i produces bit-identical final state/ignitionTick to member i inside the ensemble.
- Scheduling invariance: aggregate buffers are byte-identical regardless of worker count, dispatch order, or completion order.
- Probability semantics: on a crafted fixture, P̂ equals hand-counted member ignition counts / N; unburnable fuel = 0; scenario ignition cells = 1; still-Burning-at-horizon counts as ignited.
- Aggregation boundaries: never-ignited and below-support cells have explicitly undefined arrival quantiles (distinguishable from arrival 0); cells ignited in all members have all three quantiles defined; quantiles are nearest-rank over sorted integer ticks.
- Horizon determinism: horizonTicks = ceil(horizonMinutes / minutesPerTick) computed once at run start; manifest carries both; replay uses recorded ticks verbatim.
- Horizon validation: a horizon exceeding the generation's weather coverage is rejected at setup (disabled preset + reason); no worker ever surfaces the environment-field horizon throw.
- Cancel semantics: cancel mid-run discards all partial member results; no aggregate layer renders unless all N completed.
- Ensemble replay: re-running from an EnsembleManifest against the matching generation (runManifestSha256 verified) reproduces every aggregate buffer hash exactly; a mismatched generation is rejected with a clear error.
- Live view regression: outside Ensemble mode, single-member behavior, hotkeys, RunManifest bytes, and runBundle import/export are unchanged.

## Constraints (grounded in code)

- `deriveSeed(seed, streamId)` (src/engine/rng.ts:28) already separates streams: terrain ids 2/3/4 (src/engine/data/synthetic.ts:14-16), sequential sim RNG id 0 (engine.ts:173), ember counter-based RNG 0x454d4245 with per-(tick,cell) addressing (engine.ts:454,554). Missing piece is IDENTITY separation; per the seed-mechanism decision it must be an OPTIONAL override (e.g. GridConfig.simSeed? defaulting to seed) so CompleteProfileConfiguration and live manifests are untouched. Both RNG paths must key off it.
- Per-cell arrival already exists: `grid.ignitionTick` (Int32Array, -1 = never; grid.ts:71-72, written engine.ts:368/597, reset 618). NO engine recording changes — each member exports its final ignitionTick; both layers derive from it.
- Horizon units: `minutesPerTick = cellSizeM / REFERENCE_CELL_M` (engine.ts:164, types.ts:238-241) — ticks are not resolution-invariant; sim-minutes is.
- Live-weather horizon is HARD-BOUNDED: `TerrainWindEnvironmentField.resolveTick` throws past the solved series horizon (~24h/25 hourly frames — windIntegration.test.ts:10). Setup must read the generation's coverage and constrain the picker.
- Memory model: exact quantiles need all members' arrival arrays resident. Compact ticks to Uint16 (0xFFFF = never; horizonTicks ≤ 65534 always holds vs weather coverage) → N × cells × 2 B (~34 MB at 512×512, N=64). Binding constraint on N×cells; streaming/approximate quantiles are PROHIBITED (byte-identity AC).
- Members MUST be constructed from the captured normalized snapshot (`Generation.artifactBytes`: elevation/fuel/moisture×3/evt + weather JSON — store.ts:88-92, runManifest.ts NORMALIZED_PATH), never provider re-fetch in workers (async, network-bound, generation-scoped).
- RunManifest v1 (strict exactKeys, canonical-JSON identity — runManifest.ts:70-114,477-489), completeProfile.ts, and runBundle.ts are EXPLICITLY UNTOUCHED (sibling-manifest + bundle decisions). EnsembleManifest is a new document in src/engine/ensemble/.
- Worker precedent: src/engine/workers/windFieldWorker.ts.
- Store generation lifecycle (private/published/superseded, store.ts:91-99) is single-engine; Ensemble mode scopes to the PUBLISHED generation and must not fight that lifecycle (a generation swap while in-mode invalidates the scenario).
- Live hotkeys Space/S/R are app-global (App.tsx:17-34); suspend while in-mode.
- Seed schedule: memberSeed_i derived via deriveSeed from a dedicated ensemble stream; manifest records the RESOLVED seed list plus rule id so replay survives rule changes.

## Blast radius (predicted)

- src/engine/types.ts, src/engine/grid.ts, src/engine/engine.ts — optional sim-seed override, both RNG paths
- NEW src/engine/ensemble/ — seed schedule, member runner contract, aggregation (counts + nearest-rank quantiles), EnsembleManifest (parse/canonicalize/export)
- NEW src/engine/workers/ensembleWorker.ts — snapshot-fed member execution
- src/state/store.ts — mode state, scenario capture, worker orchestration, cancel
- src/App.tsx — mode-aware chrome, hotkey suspension, PlaybackBar slot swap
- UI: MapView.tsx (scenario markers, aggregate layers), new probability/arrival layer module (fireLayer.ts as pattern), Legend.tsx, StatusBar.tsx (toggle), PlaybackBar.tsx (slot), panels/SimulationPanel.tsx (context)
- NEW UI: EnsembleBar (pickers, Run/Cancel/progress, layer switch, Exit)
- Tests: src/engine/__tests__/ (seed separation, member replay, scheduling invariance, aggregation boundaries, ensemble manifest round-trip), src/ui/__tests__/ (layers, legend, mode chrome)
- Explicit non-goals: src/engine/data/runManifest.ts, completeProfile.ts, runBundle.ts, data/synthetic.ts — untouched

## Evidence

- src/engine/types.ts:24-31 — single seed doc: "terrain generation AND the simulation RNG stream"
- src/engine/engine.ts:158-173,453-455,553-555 — both RNG paths off grid.seed
- src/engine/grid.ts:21-28,35-72 — seed on grid config; ignitionTick per cell (-1 = never)
- src/engine/engine.ts:164,368,597,618 — minutesPerTick derivation; ignitionTick writes/reset
- src/engine/rng.ts — mulberry32/mulberry32At/deriveSeed primitives
- src/engine/__tests__/windIntegration.test.ts:10 — environment-field horizon throw (live-wind ceiling)
- src/engine/data/runManifest.ts:70-114,477-489 — strict v1 schema + canonical-JSON identity
- src/state/store.ts:84-92 — GenerationSpec + artifactBytes snapshot
- src/ui/StatusBar.tsx:22-35 — status/disclosure surface
- src/App.tsx:17-34,36-59 — chrome layout; global hotkeys

_Promoted from improvement P8 (vision, effort L)._

_Promoted from idea I12._

## Blast radius (predicted)

- src/engine/types.ts
- src/engine/grid.ts
- src/engine/engine.ts
- src/engine/ensemble/
- src/engine/workers/ensembleWorker.ts
- src/state/store.ts
- src/App.tsx
- src/ui/MapView.tsx
- src/ui/StatusBar.tsx
- src/ui/PlaybackBar.tsx
- src/ui/Legend.tsx
- src/ui/panels/SimulationPanel.tsx
- src/engine/__tests__/
- src/ui/__tests__/
