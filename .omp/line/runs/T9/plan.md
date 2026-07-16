# T9 implementation plan

## Approach
1. Extend T8 provider and complete-profile contracts with one structured prepared-result provenance shape, retaining immutable raw source bytes until publication/export.
2. Replace the minimal store manifest with a versioned canonical portable manifest assembled only after provider readiness, provenance completeness, normalized hashes, and raw hashes settle.
3. Add a deterministic ZIP Store writer and central-directory-first defensive reader with strict layout, path, compression, entry-count/size, CRC, schema, relationship, geometry, coverage, and SHA-256 validation.
4. Import verified normalized arrays through T8 private-generation providers only, preserving the original manifest as a historical replay and never invoking live providers.
5. Add store archive actions and concise/detailed SimulationPanel inspection, download/upload controls, replay disclosure, and exact archive error presentation.

## Expected files
- `src/engine/data/providers.ts`
- `src/engine/data/{usgs3dep,landfire,landfireEvt,liveDeadFuelMoisture,openMeteo,completeProfile,runBundle}.ts`
- `src/state/store.ts`
- `src/ui/panels/SimulationPanel.tsx`
- focused engine/state/UI tests

## Test plan
- Unit-test canonical JSON and byte-identical ZIP output.
- Exercise ZIP round trip plus raw/normalized relationships and every defensive rejection class (duplicate/unsafe/missing/extra/compression/limits/hash/length/geometry/coverage).
- Exercise store import with network functions made fatal, atomic failure retention, replay age disclosure, state-affecting generation replacement, and display-only stability.
- Exercise manifest inspection/replay disclosure and archive controls in UI.
- Run only touched Vitest files and `npm run build`.

## Review rework #1
1. Make weather a seventh canonical normalized replay artifact carrying the complete lattice, timeline, and weather arrays; reconstruct an `OpenMeteoEnvironmentField` from verified imported bytes and apply every recorded tuning value.
2. Replace freshness booleans with per-provider capture-time policies tied to declared valid instants and enforce request/retrieval/capture ordering plus inclusive age bounds.
3. Make artifact role/path/provider/source-role relationships canonical and validate exact raw and normalized sets, explicit raw source URLs, geometry/configuration domains, coverage/nodata, and declared normalization/fallback decisions.
4. Establish single-owner artifact byte storage with defensive provider trust-boundary copies, exact Open-Meteo response capture, and release of superseded generation captures.
5. Add focused adversarial bundle, production acquisition, weather-equivalence, transition, retention, and post-construction failure tests; run only touched Vitest files and the build.
