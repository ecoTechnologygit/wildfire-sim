# T7 implementation plan

1. Inspect existing engine/grid/input contracts and test conventions before designing a validation harness.
2. Add compact, provenance-rich, hash-pinned historical replay fixtures only if committed EGP evidence satisfies stable-ID, licensing, time-progression, and redistributability requirements.
3. Implement pure manifest validation, deterministic common-grid rasterization, replay execution through `SimulationEngine`, timestamp metrics, arrival intervals, reports, and independent held-out ratchets.
4. Add an offline `npm run validate` command and focused deterministic validation tests.
5. Run focused tests/build smoke checks, document decisions/handoff, and commit all tracked artifacts.

## Expected files

- `src/engine/validation/`
- `src/engine/__fixtures__/historical/` only when compliant source evidence exists
- `src/engine/__tests__/validation/`
- `package.json`
- `.omp/line/runs/T7/{plan,decision,handoff}.md`

## Test plan

- Focused Vitest validation suite covering the required pure contracts and ratchet failure paths.
- Run `npm run validate` with committed fixture inputs, or verify its evidence fail-closed path while no compliant source is available.
- Run the TypeScript/Vite build as a focused integration smoke check after the validation command works.
