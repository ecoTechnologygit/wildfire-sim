# T10 handoff
1. Crown V1 is initiation diagnosis only; never feed its typed rasters/events back into ROS, spread, embers, state, or canopy consumption.
2. LF2022 CBH raw values are official meters × 10; `landfireCbh` validates S16/30 m/-9999/georeferencing/domain and installs `raw / 10` atomically.
3. Provider failure settles `crownReady`, leaves surface simulation publishable, and produces unavailable/rejected crown diagnostics rather than guessed CBH.
4. Frozen sources are classified in numeric order; `sourceByramIntensityMWPerM` is reused by spotting so crown evaluation consumes no RNG and changes no ember result.
5. Grid crown classification/reason/source/tick arrays and `CrownEventRing` are fixed typed storage; reset clears diagnostics but retains CBH.
6. Fire rendering only tints crown-initiated burning sources; burning/burned and ember attribution precedence plus O(front) uploads remain intact.
7. The mandatory labels are `INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL` and `MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION`.
8. CBH implements T9’s `PreparedProviderResult` from `0cb578f` with raw metadata JSON + GeoTIFF; do not add a normalized replay array.
9. When T9’s collector lands, register successful `generation.providers.crown.prepared()` under dynamic role `crown`; omit unavailable crown rather than fabricating provenance.
