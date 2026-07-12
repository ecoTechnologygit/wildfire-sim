# T1 handoff

- Coordinate echoes map to one unique nearest requested slot within 0.001°, then must preserve batch order and one-use-per-slot.
- Sub-tolerance lattices accept exact coordinates but reject duplicates, reorderings, wrong points, and equidistant ambiguity.
- `current.time` must be calendar-valid ISO minute precision, inside the hourly horizon, and identical across locations.
- The active-front regression observes sample order `hazardous, humid`; the maximum is deliberately not last.
- It asserts two samples, hazardous representative weather, and `active-front` provenance after the tick.
- Preserve same-pass representative selection; do not add a second weather scan.
- Focused evidence: 41 tests in five T1 suites passed; `tsc --noEmit` passed.
