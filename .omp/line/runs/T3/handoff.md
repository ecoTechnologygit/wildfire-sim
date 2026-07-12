# T3 handoff
- GeoTIFF decode now rejects rotated/skewed, south-up, reversed/nonfinite, and extent-inconsistent affine geometry before reading raster values.
- Valid north-up tiepoint/pixel-scale and explicit affine rasters retain strict pixel-center resampling and atomic installation.
- Viridis is a fixed 256-entry byte LUT with exact endpoints and strictly increasing CIELAB lightness.
- Fire tick/upload uses preallocated front storage, one callback, and WebGL2 unpack-row controls over one persistent pixel buffer.
- Store readiness tests independently rebuild/reset each generation and cover stale failure/success/status, selected elevation error persistence, and queued timer races.
- Focused evidence: 5 Vitest files, 56 tests passed; `npm run build` passed TypeScript and Vite.
- Prior live Paradise evidence remains `live-smoke-output.json`: HTTP 200 TIFF, 402×402, 160000/160000 coverage, 122.641–1010.155 m.
- External USGS/CORS/network failure remains intentionally blocking and retryable; no fallback, cache, or partial install was added.
