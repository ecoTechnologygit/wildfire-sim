# T11 decisions

- WFIELD-1.0 is a clean-room deterministic weighted continuity projection on a terrain-following mesh. It records governing equation, initialization, boundaries, weights, iteration cap, residual, and memory estimate; it explicitly does not claim CFD, momentum, thermal, eddy, or operational accuracy.
- Direct NBM GRIB decode is intentionally not bundled. The validator accepts only a trusted decoded direct capture plus retained raw bytes and fails closed for absent/invalid metadata, bitmap, units, time, coverage, or hashes.
- MODIS LAI remains explicit operator input with official collection/version, QA, scale, native-cell identity, metadata, and bytes required. No credentials or rejected-QA substitution is accepted.
- LF2022_CH_CONUS is validated as S16/-9999 metres×10 and converted to metres. Floors/Raupach and explicit Floors nonforest mappings avoid undocumented multipliers; Charnock includes deterministic tolerance, cap, and zero-wind behavior.
- Solved vectors are canonical 10 m wind; existing Rothermel/WAF path remains the only midflame adjustment seam. Raw NBM is comparison-only.
- Store selection requires all 25 immutable frames and retained raw artifacts before a private replacement. Any preparation or horizon error pauses/rejects and retains prior publication; clearing terrain mode is explicit.
- T9 dynamic prepared-provider/artifact ownership is reused for windField, with optional validated manifest provenance rather than a parallel schema. UI discloses mixed vintages/resolutions and diagnostic limitations.
