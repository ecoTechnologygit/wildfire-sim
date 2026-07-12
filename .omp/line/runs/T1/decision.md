# T1 exceptional rework #3 decision

Coordinate validation retains the documented 0.001° Open-Meteo echo bound but no longer treats every in-bound coordinate as the response-index slot. It finds the unique nearest requested lattice point, rejects equal-distance ambiguity, requires that point to be the response-index slot, and records each slot exactly once. This preserves valid exact responses for sub-tolerance 3×3 lattices while rejecting duplicated, reordered, wrong, and midpoint-ambiguous coordinates.

`current.time` now uses the same calendar-valid ISO-minute parser as the hourly timeline, with hourly timestamps additionally constrained to `:00`. Every current timestamp must fall within its response's complete hourly forecast window and match the other locations in the batch. Hourly timeline agreement is checked first so a shifted location still reports the more fundamental batch-timeline defect.

The active-front regression now ignites and observably samples the hazardous eastern source before the humid western source. It asserts sample order `hazardous, humid`, exactly two samples, the hazardous representative weather, and `active-front` provenance after the tick. Spread tuning is fixed at 20 so the reordered deterministic random stream still produces a distinct hazardous-region footprint while the humid region remains unchanged.

Rejected alternatives: shrinking the global tolerance without one-to-one assignment, accepting arbitrary current strings, remapping reordered payload entries, or relying on ignition comments without observing source sample order.

Evidence: the focused Open-Meteo/environment suites passed 15 tests; all five prior T1-focused suites passed 41 tests; `tsc --noEmit` passed with no diagnostics.
