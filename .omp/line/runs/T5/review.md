## REJECT @ ee27b30a — 2026-07-13T02:58:54.732Z

Reject: the production diff does establish a single Rothermel ROS path, but two explicit test-contract criteria are not demonstrably satisfied, so I would not merge it yet.

Must fix:
1. Add true `SimulationEngine` integration coverage in `src/engine/__tests__/engine.test.ts` (or an equivalent focused integration test) that varies only `deadFuelMoisture1hPct`, only `deadFuelMoisture10hPct`, and only `deadFuelMoisture100hPct`, and observes a corresponding change in the engine’s production spread outcome for fuel models with nonzero loading in each class. The current `rothermel.test.ts` calls the helper directly and therefore cannot catch dropped/misordered array wiring, wrong source/target indexing, or bypass of the three arrays in `SimulationEngine.step`.
2. Extend preparation/readiness boundary tests to inject invalid values into the 10h and 100h arrays as well as the 1h array, including representative non-finite and out-of-contract/class-invalid cases, and assert readiness rejects with the correct class-specific diagnostic. The implementation validates all classes, but the current parameterized test always supplies the bad value as the first argument to `uniformDeadFuelMoisture`, leaving the explicit three-class rejection contract undefended.

## APPROVE @ 9c1815f7 — 2026-07-13T03:06:26.664Z

Approve: the complete diff satisfies the card and is merge-ready, with rework head `9c1815f7` passing deterministic build and all 122 tests. Evidence: one production Rothermel path consumes explicitly named 1h/10h/100h percent-dry-mass arrays; old factorized physical path, generic moisture, and ambient-RH heuristic are removed; Scott–Burgan mapping, SI/customary conversions, Rothermel/Albini wind/slope projection, fail-closed fuel/moisture validation, allocation-free hot-path execution, cited reference vectors/tolerances, engine-level class wiring, invalid-value boundaries for all classes, and unrelated engine/render behavior are covered. No T4 live-data, Nelson, persistence, replay, or moisture-map scope leaked. Remaining fixed 90% live-fuel assumption and deterministic dead-moisture fixture are explicit and in scope pending T4.

