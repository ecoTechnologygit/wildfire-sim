# T17 handoff — COMPLETE

All acceptance criteria met (tsc clean, `npm run build` clean, 507/507 vitest tests
green, Playwright e2e smoke green). See decision.md for full detail; key points a future
task in this area must know:

1. `ctx.grid` in `engine.ts` is a non-enumerable getter on purpose — a real, bisected
   ~1000x vitest-only perf pathology. Do NOT "fix" it to `enumerable: true` or a stored
   property.
2. `FireRasterLayer` runs TWO parallel texture representations selected by display mode:
   `'base'` mode → RG32I data texels + in-shader color (`FRAGMENT_SOURCE_DATA`); every
   other mode (fuel/elevation/moisture/outputs) → the original CPU-composited RGBA path
   (`writeRasterCell`, completely unchanged). This split is deliberate (see decision.md's
   "what moved to the GPU, and what deliberately didn't") — extending the data-texel path
   to another mode is a real, separate design effort (those modes need auxiliary per-cell
   data — elevation scale bytes, moisture class, output quantity — that isn't reducible to
   `{state, ignitionTick, attribution, crown}`), not a quick follow-up.
3. `engine.ignite()` now pushes onto `proposalTargets` (so `ignitedCells` includes manual
   ignitions) and a still-burning cell's crown re-evaluation is tracked via the new
   `engine.crownChangedCells` view. Both exist because `tickUpdate` is now
   `retiredCells ∪ ignitedCells ∪ crownChangedCells`-driven instead of a full-frontier
   repaint — if you add another per-tick mutation to an already-burning cell's grid fields
   that `writeRasterCell`'s Burning branch reads, it needs the same "did this change"
   tracking or 'base'-mode rendering will silently go stale for that signal.
4. `stats.texelsUploaded` is the renderer-efficiency counter; `fireLayerUpload.test.ts` is
   the reference for how to construct a controlled fixture (override
   `ignitedCells`/`retiredCells`/`burningCells` as instance properties on a real engine —
   own properties shadow the prototype getters) without depending on real spread physics.
5. `scripts/benchmark.ts` (`npm run benchmark [rows] [ticks]`) is evidence-only, not
   CI-gated. It deliberately only uses pre-T17-stable engine API so it can be re-run
   against an older commit for a true before/after — see decision.md for the exact
   git-checkout procedure used to produce the recorded numbers.
6. Playwright (`@playwright/test`) was installed via `npm install --no-save` this session
   (not previously present in this environment) — package.json/lockfile untouched by that
   install. `npm run test:e2e` should work in any environment where it's already present.
