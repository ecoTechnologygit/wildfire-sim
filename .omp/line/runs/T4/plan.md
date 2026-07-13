# T4 implementation plan

## Approach
1. Implement strict, independently testable source primitives: NetCDF Classic decoding and gridMET temporal/spatial interpolation; Open-Meteo NBM request/byte decoding; NFDRS/Nelson conditioning; common edge-strict bilinear sampling.
2. Compose a fail-closed live dead-fuel provider that stages all three arrays, validates every burnable cell and freshness, persists exact response bytes transactionally, then installs arrays and publishes metadata. Implement explicit offline replay from a versioned content-addressed manifest.
3. Extend provider contracts/store orchestration with loading/ready/error/replay-unavailable metadata and snapshot actions, replacing the production synthetic provider without changing controlled test fixtures.
4. Add exclusive moisture display/class selection, fixed color scales, masking/fire precedence, provenance/valid-time legend, StatusBar freshness/coverage, and moisture-only replay controls.
5. Exercise source parsing, interpolation boundaries, physical conditioning, persistence/replay corruption and reference counting, provider readiness, Rothermel delivery, rendering invalidation, and UI disclosure with focused Vitest tests; run the TypeScript/Vite build.

## Files
- `src/engine/data/{providers,gridmet,nelson,openMeteo,moistureStorage,liveDeadFuelMoisture}.ts`
- `src/state/store.ts`
- `src/ui/{moistureLayer,fireLayer,MapView,Legend,StatusBar}.tsx?`
- `src/ui/panels/SimulationPanel.tsx`
- focused tests under `src/engine/__tests__`, `src/state/__tests__`, `src/ui/__tests__`
- package metadata only if a platform capability is missing
- T4 run artifacts

## Test plan
Use deterministic hand-built NetCDF Classic payloads and exact Open-Meteo JSON bytes. Assert request identities, metadata/units/times, strict edges/corners/fill handling, daily/hourly freshness cutoffs, model limits and reference vectors, complete burnable coverage, atomic persistence, byte-identical replay without fetch, hash/schema/geometry failures, reference-count deletion, three-class engine delivery, fixed rendering endpoints/masks/fire precedence, invalidation behavior, and user-visible status/provenance/replay identity. Run only T4-focused Vitest files and `npm run build`.
