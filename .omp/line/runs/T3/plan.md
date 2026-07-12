# T3 rework #1 plan

## Approach
- Validate GeoTIFF affine geometry before raster reads: obtain the embedded origin and pixel steps, reject rotation/skew and south-up/east-reversed transforms, and require the affine-derived corners to match the normalized returned extent.
- Replace module-time Viridis interpolation with the canonical 256-entry precomputed byte table and verify every adjacent entry increases in CIELAB perceptual lightness.
- Make the renderer hot path allocation-free with preallocated burning-front storage, one stable flush callback, and WebGL2 unpack-row state so dirty bands upload directly from the persistent full texture buffer.
- Extend deterministic provider, engine/store race/readiness/timer, elevation-state, and render upload tests for every reviewer finding while preserving the accepted live-smoke evidence.

## Expected files
- `src/engine/data/usgs3dep.ts`
- `src/ui/elevationLayer.ts`
- `src/ui/fireLayer.ts`
- Focused tests in `src/engine/__tests__/` and `src/ui/__tests__/`
- `.omp/line/runs/T3/{plan,decision,handoff}.md`

## Test plan
- Run focused Vitest files for USGS decoding/fetch failures, engine all-input readiness, store generation/timer races, Viridis, and allocation-free dirty-band uploads.
- Run the TypeScript/Vite build after focused behavior passes.
