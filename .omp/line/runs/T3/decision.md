# T3 decision record

## Provider geometry and atomicity
The decoder now treats the embedded affine as authoritative before raster I/O: X must step east, Y must step south from a north-edge origin, rotation/skew is rejected, and affine-derived corners must match the normalized extent at the raster dimensions. This fail-closed check prevents `getBoundingBox()` normalization from disguising incompatible orientation while retaining strict pixel-center bilinear resampling and one atomic elevation install.

## Readiness ownership
`SimulationEngine` continues to own the all-settled provider/factor barrier, including asynchronous moisture and factor preparation. Store callbacks remain generation-scoped, queued timers retain an engine identity check, and loading/error replacement keeps a previously selected elevation mode without exposing a stale tint.

## Display and allocation strategy
Viridis is a literal 256-entry byte LUT rather than runtime-expanded control points; endpoints remain `#440154` and `#FDE725`, with quantized entries preserving strictly increasing CIELAB lightness. The fire renderer preallocates its previous-front array, schedules one stable callback, and uses WebGL2 `UNPACK_ROW_LENGTH`/`UNPACK_SKIP_ROWS` to upload dirty bands from the persistent full-grid pixel buffer without `slice`, closures, or `subarray` views in the tick/frame path.

## Alternatives rejected
- Trusting the normalized bounding box or resolution magnitudes: either can conceal rotation, skew, or south-up storage.
- Runtime palette interpolation: it is not the specified fixed LUT and performs module-initialization approximation work.
- Per-band typed-array views: even `subarray()` allocates a view object on every dirty upload.
