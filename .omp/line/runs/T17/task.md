# T17 — Eliminate per-tick allocations and move fire-age rendering to the GPU

status: queued · rework: 0 · created: 2026-07-18T17:29:18.456Z

## Spec

## Pitch

At 40 ticks/s the per-tick path still allocates — but not where P12 claimed. The frontier buffers, proposal arrays, and renderer diff buffer are already reusable (T6 hot-path work). The real remaining garbage: the store materializes every ember AND crown ring event as fresh objects every tick, the engine allocates one influence-context object per step, and active spotting allocates one RNG closure per source per tick. Additionally the renderer repaints the whole frontier every tick CPU-side purely to animate fire age. Eliminate the verified allocations, move age coloring to the GPU so texture uploads become O(changed cells), and prove byte-identical outcomes. (Effort: L after folding the renderer in — was M.)

## Grounded reality (P12 claims vs today's code — verified 2026-07-17)

ALREADY DONE (T6; no work needed): reusable current/next frontier buffers + swap (engine.ts:393-402,586,603); preallocated proposal masks (198-201); `burningCells` documented no-clone live view (354-357); renderer diffs via preallocated `prevBurning` Int32Array (fireLayer.ts:191,290,328-335).

REMAINING (this card):
1. DOMINANT GC: store tick sync calls `emberEvents.entries()` + `crownEvents.entries()` EVERY TICK (store.ts:602-603; publishState 527 once per publication) — arrays of per-event objects from the rings (4096-slot ember ring; crown ring crown.ts:127-180) at up to 40 tps.
2. `const ctx: InfluenceContext = {…}` per step() (engine.ts:386).
3. Spotting: one `mulberry32(deriveSeed(…))` closure per eligible source per tick (engine.ts:554).
4. Renderer: O(frontier) CPU repaint per tick because burning color = f(tick − ignitionTick) is computed CPU-side per cell (fireLayer paintCell); texture stores colors, so age animation forces full-frontier repaint + dirty-band uploads.
NON-GOAL: `stats()` object literal per tick (engine.ts:638-647) stays — its fresh identity is the zustand change-detection trigger; one small object/tick is noise.

## Decided

- Ring snapshots: VERSION-GATED lazy materialization. Each event ring (ember, crown) keeps a monotonic version bumped on push AND clear; the tick sync re-materializes an event array ONLY when its ring version changed, else reuses the previous array (identity-stable → zustand skips re-renders on quiet rings for free). No UI-pull pattern; the store remains the single publish path.
- Influence context: instance-held mutable ctx reused across step() calls; engine already rewrites windTowardE/N per source, so no stale-field leakage path exists — assert with a test that per-source ctx fields are fully overwritten each phase.
- Ember RNG: replace the per-source closure with an inline mulberry32 state advance (same constants, same sequence, zero allocation). Byte-identity enforced by the existing spotting replay suite (spottingEngine.test.ts:125-135) which compares full event streams.
- Renderer (FOLDED IN, user call): GPU-side age. The texture stops storing colors and stores per-cell DATA texels (cell state + ignitionTick, integer texture — WebGL2 is already required by the layer; attribution bits if paintCell uses them — builder must inventory paintCell inputs and reproduce exactly). The fragment shader computes burning color from (uTick − ignitionTick) with the SAME ramp as today; burned/fuel colors from state. Per-tick work becomes: upload texels for ignited + retired cells only; age animation costs zero CPU and zero uploads. `prevBurning` scan-and-copy is deleted — the engine exposes the changed cells directly.
- Engine changed-cells contract: expose `ignitedCells` (this tick's committed ignitions — the proposalTargets content) and `retiredCells` (burned-out this tick, collected into a reusable instance buffer during the commit loop at engine.ts:587-592) as documented live views with the same lifetime contract as burningCells ("valid until the next step"). Zero new per-tick allocations.
- Verification: CI gates CORRECTNESS ONLY (byte-identity + behavior); perf claims are proven by a committed benchmark script (large-front scenario, N ticks; reports ticks/s and a heap-delta proxy) whose before/after numbers are recorded in decision.md. No flaky CI allocation thresholds.

## Acceptance criteria

- Byte-identity: a seeded long-run fixture (spotting ON, large front) produces identical grid state, ignitionTick, and ember/crown event streams before/after all changes; the existing spotting byte-identity and determinism suites pass unchanged.
- Ring versioning: pushing bumps version; clear bumps version; tick sync materializes a new array iff version changed (unit-tested); quiet-tick sync performs zero event-object allocations (asserted structurally via the version-gate branch, not heap measurement); panels render identical content.
- Hot path: step() allocates no context object and no RNG closures in any phase, spotting active or not (the reused ctx and inline RNG are the only mechanisms; enforced by the byte-identity suite plus a code-review-level check recorded in the card — no source-text tests).
- Changed-cells views: ignitedCells/retiredCells are exact (every commit-loop transition appears in exactly one list), carry documented lifetimes, and allocate nothing per tick (reusable buffers; length-reset pattern).
- Renderer parity: for the same engine state and tick, the shader-computed burning/burned/fuel colors match today's CPU ramp (extract the ramp as a pure shared function; compare shader constants against it in a unit test; one browser smoke verifies rendered output visually tracks ignition→spread→burnout across a view change).
- Renderer efficiency: per-tick texture upload region covers only changed cells' rows (dirty-band accounting extended with an uploaded-texel counter; test asserts counter scales with changes, not frontier, on a smoldering-front fixture where frontier >> changes).
- Renderer lifecycle: grid replacement (setGrid), reset/full invalidation, hidden-tab flush, and WebGL resource cleanup keep working — targeted tests for the paths this card touches (texel encode/decode pure function; upload accounting; NOT P16's full layer suite).
- Benchmark: scripts benchmark committed; decision.md records before/after ticks/s and heap-delta proxy on the large-front scenario.
- UI regression: diagnostics panels (ember/crown), legend, and playback behavior unchanged.

## Constraints (grounded in code)

- Zustand identity semantics: fresh array identity exactly when ring content changed (version gate provides both directions: no churn on quiet ticks, guaranteed new identity on change). stats() identity per tick is load-bearing — untouched.
- Spotting RNG discipline (engine.ts:450-455): pre-T6 sequential local stream must stay byte-for-byte; the inline advance must replicate mulberry32's exact constants/state transitions per draw, per source address.
- InfluenceContext flows into registry.combined/combinedLanding (factors.ts) — reused instance must have every field written before each use (test with a synthetic factor recording observed ctx values).
- WebGL2 is already assumed (fireLayer casts to WebGL2RenderingContext); integer textures (e.g. R32I/RG16UI) are in-spec. ignitionTick is Int32 (-1 = never); encoding must preserve -1 and large ticks; texel format choice documented in decision.md.
- fireLayer currently owns: projection quad, dirty-band upload, hidden-tab flush (visibilitychange, fireLayer.ts:229), program cache per shaderData — the rewrite must preserve these behaviors; P16 (full layer test suite) remains a SEPARATE card; only paths modified here get targeted tests.
- Engine event rings: ember ring 4096 (T6), crown ring CROWN_EVENT_CAPACITY (crown.ts:127) — version counters live on the rings, not the store.
- publishState's entries() call (store.ts:527) unifies onto the same version-gated snapshot helper.

## Blast radius (predicted)

- src/engine/engine.ts — instance ctx, inline ember RNG advance, retiredCells buffer + views, ring version plumbing
- src/engine/crown.ts + ember events module (engine-side ring, likely engine.ts/spotting.ts) — version counters, snapshot helper
- src/state/store.ts — version-gated event snapshots in tick sync + publishState
- src/ui/fireLayer.ts — data-texel texture, age-in-shader, changed-cells uploads, prevBurning removal, upload counters
- src/engine/__tests__/ — long-run byte-identity fixture, ring-version tests, ctx-overwrite test, changed-cells exactness
- src/ui/__tests__/ — color-ramp parity, texel encode/decode, upload accounting; one browser smoke
- NEW scripts/ benchmark (evidence-only, not CI-gated)
- Non-goals: stats() allocation; P16's full layer suite; any spread-behavior or schema change

## Evidence

- src/engine/engine.ts:354-357,386,393-402,450-455,554,586-604,638-647 — live view, per-step ctx, reusable buffers, RNG discipline, closure, commit loop, stats literal
- src/state/store.ts:527,595-606 — publishState + per-tick entries() on both rings
- src/engine/crown.ts:127-180 — ring + entries() object materialization
- src/ui/fireLayer.ts:191,229,290,312-335 — diff buffer, visibility flush, O(frontier) age repaint
- src/engine/__tests__/spottingEngine.test.ts:125-135 — byte-identity replay guard (RNG equivalence enforcement)

_Promoted from improvement P12 (perf, effort M → L with renderer folded in)._

_Promoted from idea I17._

## Blast radius (predicted)

- src/engine/engine.ts
- src/engine/crown.ts
- src/engine/spotting.ts
- src/state/store.ts
- src/ui/fireLayer.ts
- src/engine/__tests__/
- src/ui/__tests__/
- scripts/
