# T3 implementation plan

## Approach
- Add a strict USGS 3DEP provider with separately testable URL construction, response/decode validation, pixel-center bilinear resampling, atomic install, and provenance.
- Make engine readiness explicit and fail-closed, then scope store lifecycle/status callbacks to each replacement engine generation and guard every simulation action at both engine and store boundaries.
- Replace the fuel boolean with one persistent display mode and add cached per-grid Viridis elevation rendering/legend utilities without touching model arrays.
- Update controls, status/provenance copy, source catalog, slope provenance, and styles to expose loading/error/retry and exclusive display behavior.
- Remove production synthetic elevation/default provider composition while retaining controlled elevation providers for deterministic tests.

## Expected files
- `src/engine/data/{usgs3dep,providers,sources,synthetic}.ts`
- `src/engine/{engine}.ts`, `src/engine/factors/slope.ts`, `src/state/store.ts`
- `src/ui/{elevationLayer,fireLayer,MapView,Legend,PlaybackBar,StatusBar}.tsx?`, `src/App.tsx`, panels and `src/styles/global.css`
- Focused engine/UI tests under `src/engine/__tests__` and `src/ui/__tests__`

## Test plan
- Pure provider tests: bounded URL, ArcGIS/content/decode/metadata failures, orientation/georeferencing, strict bilinear coverage/nodata/nonfinite/outside, and atomic preservation.
- Rendering tests: Viridis endpoints/clamp/negative/flat/ticks, cached replacement scale, display exclusivity, and fire/burn precedence.
- Readiness/store/UI tests: initial guards, all-provider settle, error/retry/stale generation, immediate grid replacement, mode restoration, labels and disabled controls.
- Run only focused Vitest files plus TypeScript/Vite build, then execute one direct sanitized Paradise 3DEP production-path smoke and record evidence in handoff.
