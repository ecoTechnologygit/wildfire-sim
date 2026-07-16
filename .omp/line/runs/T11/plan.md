# T11 implementation plan

Completed:
- Added clean-room deterministic WFIELD-1.0 terrain-following mass-consistent solver, explicit mesh/boundary/weight/convergence diagnostics, allocation-free E/N interpolation, strict horizon guard, and dedicated worker handler.
- Added fail-closed direct NBM decoded-capture validation (identity, cycle/lead/valid times, grid/halo, bitmap/nodata, bounds, units, scan, raw bytes/hash), operator-only MODIS MCD15A2H v6.1 LAI validation/source-cell mapping, and LF2022_CH_CONUS S16/nodata/decimetre canopy validation.
- Added Floors/Raupach forest, explicit nonforest table, and deterministic neutral Charnock water roughness functions.
- Integrated prepared wind provider through ProviderSet/engine readiness, T9 dynamic prepared-role/artifact collection, optional manifest wind provenance (frame hashes, horizon, convergence, disclosure), store operator selection/atomic replacement/recovery, horizon pause, and StatusBar disclosure.

Verification:
- Focused T11 matrix and T8/T9/store/UI regressions passed.
- `npm run build` passed TypeScript and Vite production build.
