# T3 handoff
- Mandatory elevation lives in `src/engine/data/usgs3dep.ts`; it makes one collared, bounded F32 request and installs only after strict 100% bilinear coverage.
- Engine and store both fail closed; store generation tokens prevent stale callbacks and `displayMode` is the exclusive `base|fuel|elevation` state.
- Elevation rendering uses the current grid’s untouched Float32 meters, generation-cached min/max/RGBA, and fixed Viridis; fire/burn composition always wins.
- Focused evidence: 9 Vitest files, 59 tests passed; `npm run build` passed (TypeScript + Vite).
- Live Paradise smoke on 2026-07-12: sanitized HTTP 200 `image/tiff`; request/output 402×402; returned extent exactly matched request.
- Live coverage was 160000/160000; range 122.641–1010.155 m; center 566.598 m; full JSON is `live-smoke-output.json`.
- External risk: browser-direct readiness still depends on USGS service/CORS/network availability and normal HTTP caching; failure is intentionally blocking and retryable.
- LANDFIRE and Open-Meteo fallback/activation behavior was preserved; no elevation fallback, cache, proxy, hillshade, or slope-formula change was added.
