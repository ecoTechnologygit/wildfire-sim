# T4 rework #1 decision record

## Scientific model
The conditioner is a deterministic TypeScript translation of FireLab NFDRS4 `DeadFuelMoisture` 1.0.0 at commit `c6368b0f317fff33ab5358b95078919fa25d5550` (`lib/NFDRS4/src/deadfuelmoisture.cpp` and `include/deadfuelmoisture.h`), which identifies itself as Nelson (2000) modified by Bevins (2005). It uses the standard NFDRS4 0.2 cm and 0.64 cm sticks, adsorption coefficients, radial nodes, heat/moisture diffusion, rain runoff, condensation, evaporation, sorption, and exact reference update ordering. The first sample initializes every radial node to the NFDRS4 sorption-isotherm equilibrium; samples 1–72 are complete one-hour updates. We preserve the upstream loop’s deliberate/observable first-substep update ordering rather than “correcting” it.

Independent vectors were produced by compiling the pinned upstream C++ with `clang++ -std=c++17 -O2`, initializing it identically, calling `DeadFuelMoisture::update(et=1, prcpAsAmnt=true)` for 72 observations, and recording `100 * meanWtdMoisture()`. The TypeScript port was not involved in vector generation. A $10^{-9}$ percent-dry-mass tolerance catches coefficient, solar, rain, transition-order, and final-hour/off-by-one changes.

## Strict sources and geography
The gridMET decoder remains intentionally CDF-1-specific. It validates list tags/counts, dimension IDs and lengths, unique names/attributes, supported scalar/packed types, exact aligned sizes and non-overlapping offsets, finite regular WGS84 axes with CF axis/standard-name metadata, an EPSG:4326 latitude/longitude grid mapping, exact packing/fill/missing metadata, finite unique daily UTC time values, and strict 0–40% values. It normalizes to a south-first regular lattice only after proving regularity. Temporal selection validates daily cadence even for in-memory callers; spatial sampling requires four finite corners at every inclusive source-center edge.

Lower-48 support uses a Census-derived contiguous-US perimeter and requires all four corners of the simulation bbox plus one gridMET-cell collar to lie inside it. This intentionally rejects ocean, Canada, Mexico, Alaska/Hawaii, and coastal/cross-border collars before any fetch. NBM uses the same production geography gate, aligned UTC valid hours, named model/variables, exact timelines and units, physical bounds, and a unique ordered regular returned lattice within the NBM snap tolerance; unrelated, duplicate, swapped, irregular, or distant members cannot be assigned by array position.

## Atomic live and replay behavior
Live preparation stages all arrays, metadata, and exact payload identities without touching the grid. Freshness and all burnable-cell coverage are checked before one IndexedDB transaction stores both exact response blobs plus the complete manifest; only then are all three typed arrays installed. Any network, HTTP, decode, conditioning, coverage, quota, transaction, or freshness failure leaves every prior array unchanged and cannot load a cached snapshot.

Schema 2 manifests structurally validate every untrusted IndexedDB value and identify target CRS/registration/orientation, both requested/returned NBM lattices, decoded gridMET lattice, collar, sampling, CDF packing, model/variables, temporal selection/hold/cadence, conditioning lookback/step/initialization, source times, request URLs, algorithm version, hashes, and lengths. Replay validates these identities, performs zero fetches, reruns the same source path, and must recreate byte-identical `Float32Array`s. IndexedDB save explicitly aborts on synchronous storage/quota errors; deletion removes blobs only after the last manifest reference.

## Disclosure and rendering
Provider errors retain any metadata known before freshness/storage failure. Status always distinguishes live composite state from replay/current-age exemption and displays both valid times, both ages, coverage, and identity. Legend provenance comes from the prepared provider status rather than hard-coded source claims. Snapshot controls disclose valid time, bbox, identity, limitations, and behaviorally invoke refresh/replay/delete.

Moisture scale construction stays static and outside ticks. Explicit class and grid/snapshot invalidations repaint/upload exactly once; ordinary fire ticks update only dirty front row bands. All five nonburnable fuel models mask moisture, while exact burning and burned colors take precedence. Synthetic moisture was renamed and labeled as an explicit test/calibration benchmark; production store generations construct only `liveDeadFuelMoisture`.

## Alternatives rejected
- Hourly lag/equilibrium approximation: scientifically incompatible with the selected NFDRS4 Nelson stick state model.
- General NetCDF package: broader surface area with less visible enforcement of this dataset’s exact CDF-1 contract.
- Rectangular “CONUS” bounds, coordinate-position assignment, clamping, nearest fill, or nodata renormalization: each can silently claim unsupported or malformed source data.
- Prepared-array persistence or last-known-good fallback: neither reproduces exact retained source inputs nor satisfies fail-closed live behavior.
