# T2 handoff
- Batched Open-Meteo response order maps entries to requested lattice slots; returned coordinates are metadata only.
- Coordinates are still fail-closed for finite values and inclusive latitude/longitude legal ranges.
- Requested lattice geometry continues to drive `OpenMeteoEnvironmentField.sampleInto` interpolation.
- Recorded default-bbox coordinates cover real model snapping and duplicate returned model cells.
- EnvironmentPanel visibly renders `weatherError` and `MANUAL CONTROLS AVAILABLE` in the alert.
- Focused Vitest: 2 files, 15 tests passed.
- `tsc --noEmit` passed; `vite build` passed (existing large-chunk advisory only).
- Live default-bbox smoke: HTTP 200, 25 locations, 168 hours; resolved 90-minute center sample was finite (2.860 m/s, 199.500°, 18.000%, 31.950 °C).
- Live weather remains externally dependent on Open-Meteo availability and browser network policy; no retry/proxy behavior was added.
