# T3 decision record

## Raw affine authority
`decode3depGeoTiff` reads affine values through the GeoTIFF file-directory `hasTag`/`getValue` API and never uses `getOrigin()`, `getResolution()`, or `getBoundingBox()`. The authoritative pixel-edge extent is computed from the validated raw affine and positive integer raster dimensions before `readRasters()`.

Exactly two forms are supported:
- `ModelTiepoint`: exactly six finite numbers with raster I/J/K all zero and model Z zero, paired with `ModelPixelScale`: exactly three finite numbers with positive X/Y and nonnegative Z. Pixel edges are `west=X`, `north=Y`, `east=X+scaleX*width`, and `south=Y-scaleY*height`.
- `ModelTransformation`: exactly 16 finite row-major numbers representing an axis-aligned north-up affine. X scale is positive, Y scale is negative, X/Y rotation and Z coupling are zero, the Z row is identity, and the final homogeneous row is `[0,0,0,1]`.

Any simultaneous transformation and tiepoint/scale tags, missing tiepoint/scale partner, nonzero tiepoint raster offset, malformed/nonfinite value, reversed/south-up step, skew/rotation, nonidentity Z/homogeneous term, or nonfinite/degenerate derived extent fails before raster reads. Because resampling still completes in temporary storage before one elevation-array install, these failures cannot partially alter the destination.

## Alternatives rejected
- Correcting nonzero tiepoint I/J/K offsets was rejected for this narrow service contract: current ArcGIS output uses `[0,0,0]`, and failing closed avoids guessing about unneeded raster-space anchoring.
- Comparing GeoTIFF.js convenience accessors was rejected because all three are derived from the same tags and cannot independently establish correctness.
- Preferring transformation when both affine representations exist was rejected because duplicate definitions are ambiguous even when they appear equal.
- Accepting general projective, rotated, skewed, south-up, or Z-coupled transforms was rejected because the sampler implements only geographic eastward-X/north-up-Y pixel-center geometry.

## Verification and compatibility
- Focused affected Vitest run: 5 files and 74 tests passed, including 41 USGS 3DEP cases for valid tag forms, malformed scales/transforms, offsets, conflicts, pre-read rejection, destination preservation, interpolation, and atomic installation.
- `npm run build` passed TypeScript checking and the Vite production build.
- A fresh live Paradise-area smoke returned HTTP 200 TIFF, raw zero-offset `ModelTiepoint` plus positive `ModelPixelScale`, 402×402 output, requested extent exactly equal to the raw-affine-derived returned extent, 160000/160000 coverage, and 122.641–1010.155 m elevations. Evidence is recorded in `live-smoke-output.json`.

## Preserved accepted behavior
The prior all-provider readiness barrier, generation scoping, fixed Viridis table, elevation display behavior, and allocation-free fire upload path are unchanged.
