# T18 handoff

- `projectFireQuad(bbox)` in `fireLayer.ts` is now the ONE place fire-layer
  mercator/lat projection math lives. `setGrid` just assigns its output —
  if T17 relocates call sites, keep this function's signature/semantics or
  update `fireLayerLifecycle.test.ts`'s projection describe block with it.
- `fireLayerLifecycle.test.ts` cross-checks pixel output against a live call
  to `writeRasterCell`, never hardcoded ramp bytes — safe to leave as-is
  through a T17 ramp/texel redesign; only touch it if `writeRasterCell` (or
  an equivalent per-cell paint function) is removed/renamed.
- `e2e/harness/` is a standalone, additive Vite entry (served at
  `/e2e/harness/index.html` by the dev server) — it does NOT boot the real
  `App`/store; it wires the production `FireRasterLayer` to a throwaway
  `SimulationEngine` with the repo's existing synthetic providers. Nothing
  in `src/state/store.ts` or `src/App.tsx` was touched.
- `npm run test:e2e` requires `npx playwright install chromium` once
  locally/in CI before first run (not run automatically by `npm install`).
- `npm test` composition is unchanged; the e2e spec lives outside `src/`
  and vitest's `include` glob never sees it.
