# T1 decision

The engine owns one `EnvironmentField`: MANUAL uses `ConstantEnvironmentField`; LIVE uses `OpenMeteoEnvironmentField`. A field resolves only its coarse lattice arrays for the current simulated minute, then copies bilinear samples into a reusable engine-owned object once per burning source. This keeps weather independent of Zustand, avoids a scalar/field compatibility path, and makes neighbor factor calls allocation-free.

The lattice uses odd point counts so both edges and the exact center are represented, starts near 3 km spacing, and removes pairs of intervals from the denser axis until the one-request 100-location limit is met. Forecast parsing rejects incomplete location batches, malformed or mismatched timelines, non-finite/out-of-range data, and any unit mismatch before a field can become active.

Wind direction is blended on the shortest circular arc in time and in both bilinear spatial stages. Speed, RH, and temperature use linear interpolation and all time/space inputs clamp. Raw hourly arrays and four coarse resolved arrays are retained; no full-grid raster is built.

Representative weather is selected using the allocation-free scalar risk score during the same burning-source pass and copied into reusable engine storage. Zustand makes only the final per-tick display snapshot and `RiskIndex`. Fetch success swaps fields atomically; failures mutate only status/error, while edits intentionally freeze the displayed representative plus the edit into a new constant field.

Rejected alternatives: centroid/global weather (inaccurate and contrary to the settled decision), store-driven tick feedback (non-deterministic coupling), full-grid materialization (wrong complexity), and caching wind by environment object identity (invalid for reusable local samples).
