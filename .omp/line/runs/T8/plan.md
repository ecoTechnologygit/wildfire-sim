# T8 plan

1. Map the current generation, provider-readiness, retained-input, and control paths; identify existing test seams and configuration identity.
2. Introduce explicit private versus published generation state, a complete manifest/profile contract, and atomic publication after all live or verified captured inputs settle.
3. Route provider work into the private engine only; retain a superseded published engine as render-only context and reject every advancing action until publication/cancellation restores readiness.
4. Add explicit replacement recovery, complete-profile capture/storage/integrity/compatibility validation, and UI status/actions.
5. Add focused behavior tests for ordering, stale callbacks, recovery, capture, compatibility, and blocked interactions; run those tests plus the production build.

## Expected files

- `src/state/store.ts` and state tests
- `src/engine/engine.ts`, input data contracts/storage, and engine tests
- `src/ui/panels/SimulationPanel.tsx`, playback/status/map controls, and UI tests
- `.omp/line/runs/T8/{decision,handoff}.md`

## Test plan

Use focused Vitest files covering lifecycle/store behavior and UI recovery controls, then run `npm run build`.