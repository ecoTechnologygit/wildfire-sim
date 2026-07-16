# Decision log

Append-only, one line each: `T<id> — <decision> — <why>`.
T1 — model weather as constant/live `EnvironmentField`s sampled once per burning source — preserves spatial accuracy, deterministic engine ownership, and allocation-free factor hot paths.
T2 — map ordered Open-Meteo batch members to requested lattice slots and treat returned coordinates as range-validated model-grid metadata — forecast snapping and duplicate grid cells are valid provider behavior.
T3 — require all-provider readiness and 100%-covered USGS 3DEP before simulation; derive elevation geography only from validated raw north-up GeoTIFF affine tags — prevents partial, synthetic, stale, or misregistered terrain from becoming runnable.
T5 — compute fuel/moisture/wind/slope through one Rothermel path with typed 1h/10h/100h percent-dry-mass arrays — removes factorized reference ROS and gives T4 a validated, allocation-free dead-fuel contract.
T4 — prepare one fail-closed CONUS gridMET/NBM-Nelson moisture composite and persist exact content-addressed source bytes before readiness — preserves the typed Rothermel hot path and makes explicit same-browser replay independently verifiable.
T4 — pin gridMET to the captured fixed `numrecs=0` NCSS layout, Census CB2024 mainland collar, half-cell NBM snap, and canonical time/hash replay ID — rejects structurally plausible source, geography, coordinate, and retained-identity corruption before activation.
T6 — generate nonlocal embers only as a frozen-frontier proposal phase using Rothermel’s typed Byram output, mandatory LF2024 EVT group eligibility, isolated source-addressed RNG, and a 4,096-event ring — preserves local behavior, deterministic attribution, fail-closed calibration, and bounded auditability.
T6 — retain FBFM40-to-Albini selection only as an explicit research approximation and keep local ROS scalar-only — preserves user-approved coverage without a false operational/crosswalk claim or per-neighbor allocation.
T8 — publish only a complete manifest-backed private generation, with explicit exact captured-profile fallback — provider ordering, stale callbacks, and silent synthetic substitution cannot alter a visible run.
T9 — export runs as deterministic self-contained ZIPs whose canonical manifest binds provider/role/path/URL relationships, capture-time freshness, and a full normalized weather lattice, with single-owner raw bytes — imports replay exactly, network-isolated, and fail closed without touching the published run.
T10 — keep Van Wagner crown-fire initiation diagnostic-only: evaluate the typed Byram threshold on the frozen frontier, preserve existing surface/ember/state behavior, and register successful CBH provenance as a dynamic raw-only prepared role without extending the normalized replay schema.
