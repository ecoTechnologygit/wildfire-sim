# T2 implementation plan

## Approach
- Inspect the Open-Meteo parser/field and its tests to identify the exact-coordinate and uniqueness assumptions while preserving every other validation boundary.
- Change returned-coordinate validation to require only finite, geographically legal latitude/longitude values, and map response entries to requested lattice slots by array order.
- Add real-shaped snapped-coordinate and coordinate-boundary tests; rewrite contradictory duplicate/reorder tests without reducing timeline, units, numeric/range, malformed, or cardinality coverage.
- Render the concrete weather error beside the existing manual fallback and add focused observable UI coverage following existing test conventions.

## Expected files
- `src/engine/data/openMeteo.ts`
- `src/engine/__tests__/openMeteo.test.ts`
- `src/ui/panels/EnvironmentPanel.tsx`
- `src/ui/__tests__/EnvironmentPanel.test.ts` (the Vitest include pattern requires `.test.ts`)

## Verification
- Run only the focused Open-Meteo and EnvironmentPanel tests.
- Run the repository TypeScript check/build command.
- Make one live default-bbox request through the production URL builder and parser, then construct, resolve, and sample the resulting field; retain only sanitized status/count/sample evidence.
