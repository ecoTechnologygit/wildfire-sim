# T3 rework #2 plan

## Approach
- Make raw GeoTIFF file-directory affine tags the sole geometry authority before raster I/O.
- Support exactly one of two north-up, axis-aligned forms: `ModelTiepoint` with one six-value zero-raster-offset tiepoint plus a three-value positive `ModelPixelScale`, or a fully validated 16-value homogeneous `ModelTransformation`.
- Reject missing tag partners, nonzero tiepoint I/J/K offsets, simultaneous transformation and tiepoint/scale definitions, malformed/nonfinite arrays, non-eastward or south-up steps, rotation/skew, and invalid homogeneous/Z terms.
- Derive pixel-edge west/south/east/north directly from the validated raw affine and raster dimensions; do not consult mutually derived GeoTIFF.js origin/resolution/bounding-box accessors, and independently compare the raw-derived live extent with the requested ArcGIS extent in smoke evidence.
- Add realistic tag-level tests proving malformed geometry fails before `readRasters()` and cannot alter destination elevation, while both supported official north-up forms retain existing decode/resampling behavior.

## Expected files
- `src/engine/data/usgs3dep.ts`
- `src/engine/__tests__/usgs3dep.test.ts`
- `.omp/line/runs/T3/{plan,decision,handoff}.md`

## Test plan
- Run the focused USGS 3DEP Vitest file, including raw-tag validation, pre-read rejection, atomic preservation, and valid-form resampling.
- Run affected engine/store/UI focused suites from the prior T3 change.
- Run the TypeScript/Vite build.
