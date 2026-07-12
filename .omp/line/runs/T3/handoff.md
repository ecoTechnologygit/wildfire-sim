# T3 handoff
- GeoTIFF geometry authority is raw file-directory `hasTag`/`getValue` data; never restore origin/resolution/bounding-box convenience accessors.
- Supported forms are one zero-I/J/K six-value tiepoint plus three-value positive-X/Y scale, or one 16-value axis-aligned north-up homogeneous transform.
- Duplicate affine forms, missing partners, offsets, malformed/nonfinite arrays, bad scale signs, rotation/skew, south-up/reversed axes, and invalid Z/homogeneous terms reject before raster reads.
- Pixel-edge extent is raw-affine-derived and drives unchanged pixel-center bilinear resampling; failed geometry leaves destination elevation untouched.
- Fresh live ArcGIS output uses the supported zero-offset tiepoint/scale form and matched the requested extent exactly at 402×402 with 100% coverage.
- Evidence: `live-smoke-output.json`; 5 focused Vitest files/74 tests passed; TypeScript/Vite build passed.
- Prior Viridis, fire-upload allocation, readiness, generation-race, and blocking/retry behavior remains unchanged.
- External USGS/CORS/network failure remains fatal and retryable; there is still no fallback, partial install, or application cache.
