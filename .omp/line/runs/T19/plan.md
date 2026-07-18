# T19 plan

## Approach

1. Read frozen canonical anchors: `spotting.ts` (SPHERICAL_PROXY_DISCLOSURE,
   GROUP_ELIGIBILITY_DISCLOSURE, FBFM40_ALBINI_APPROXIMATION_DISCLOSURE),
   `crown.ts` (CROWN_INITIATION_DISCLOSURE, CROWN_MIXED_VINTAGE_PROVENANCE,
   VAN_WAGNER_1977_CITATION, VAN_WAGNER_CRITICAL_INTENSITY_EQUATION),
   `runManifest.ts` (ENGINE_IDENTITY + strict parse gate), `sources.ts`
   (PUBLIC_SOURCES), `types.ts` (FUEL_MODELS/DEFAULT_TUNING/REFERENCE_CELL_M),
   `risk.ts` (heuristic framing), `rothermel.ts` (equations),
   `validation/report.ts` (T7 benchmark scope), `RATCHET.md`/`ratchet.json`,
   T7 license evidence, `scripts/run.mjs`, `SimulationPanel.tsx` provenance
   block, and its test.
2. Build `scripts/docTables.ts` (pure table builders + marker-based
   regenerate/check functions) + `scripts/genDocTables.ts` (CLI entry via
   `scripts/run.mjs`, `--check` mode).
3. Author `docs/MODEL_CARD.md` with 8 sections + 4 generated-table marker
   regions (PUBLIC_SOURCES ×1, FUEL_MODELS, TUNING_DEFAULTS, ENGINE_IDENTITY).
4. Author `README.md` (thin, no methodology claims) and `CITATION.cff`
   (CFF 1.2, version bound to `ENGINE_IDENTITY.version`, no invented license).
5. Extract `HISTORICAL_BENCHMARK_SCOPE` as a named export from
   `validation/report.ts` (pure refactor, same literal) so the scope string
   can be imported rather than retyped.
6. Add `src/engine/__tests__/docs.test.ts`: runs the generator check, asserts
   every frozen string (imported from source modules) appears verbatim in
   the model card, and asserts `CITATION.cff`'s version tracks
   `ENGINE_IDENTITY.version`.
7. Add a static model-card link to `SimulationPanel.tsx`'s
   `CURRENT PROVENANCE` block; extend `SimulationPanel.test.ts` to assert
   its href/text.
8. Add `docs:tables` script to **this worktree's** `package.json` only.
9. Verify: full `npm test`, `npm run docs:tables -- --check`,
   `npm run validate`, `npx tsc --noEmit`; demonstrate drift by mutating
   `ENGINE_IDENTITY.modelVersion` in-place, confirming `docs.test.ts` fails,
   then restoring byte-exact (checksum-verified) before committing.

## Files touched

- NEW: `README.md`, `docs/MODEL_CARD.md`, `CITATION.cff`
- NEW: `scripts/docTables.ts`, `scripts/genDocTables.ts`
- NEW: `src/engine/__tests__/docs.test.ts`
- MODIFIED: `package.json` (this worktree only — `docs:tables` script)
- MODIFIED: `src/engine/validation/report.ts` (extract `HISTORICAL_BENCHMARK_SCOPE`)
- MODIFIED: `src/ui/panels/SimulationPanel.tsx`, `src/ui/__tests__/SimulationPanel.test.ts`

## Test plan

- `npm test` (full suite) green, including new `docs.test.ts` and updated
  `SimulationPanel.test.ts`.
- `npm run docs:tables -- --check` exits 0 on committed state.
- `npm run validate` still passes (exercises `HISTORICAL_BENCHMARK_SCOPE`).
- Manual drift demo: mutate `ENGINE_IDENTITY.modelVersion`, show
  `docs.test.ts` failing on both the generator-check and verbatim-string
  assertions, then restore and re-run green.
