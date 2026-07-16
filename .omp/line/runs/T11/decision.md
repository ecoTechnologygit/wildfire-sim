# T11 decisions

- Implemented WFIELD-1.0 as a clean-room deterministic terrain-following diagnostic projection. The core is synchronous and testable; the worker delegates to it and transfers typed-array buffers.
- Kept direct NBM decode fail-closed: no GRIB decoder or external bytes are bundled. `validateNbmCapture` accepts only already-decoded messages with strict identity, cycle/lead/time, units, bitmap, coverage, and retained raw-byte hashing.
- MODIS LAI is operator-supplied only. Collection/version, granule, QA, scale, native resolution, georeferencing, source-cell identity, and raw bytes are required; rejected QA never gets generalized.
- LF2022_CH uses explicit S16/-9999/decimetre validation and metres conversion. Raupach/Floors and nonforest mappings are explicit and bounded. Charnock uses deterministic fixed-point iteration with zero-wind behavior.
- No changes were made to Rothermel or existing WAF seam; this slice only supplies canonical 10 m vector-field contracts.
