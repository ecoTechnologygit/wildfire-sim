# T8 review rework #2 plan

1. Reuse the engine’s canonical `REFERENCE_CELL_M` tuning derivation in store-side expected profile configuration so exact fallback matching uses the same contract as generation construction.
2. Extend focused store tests to exercise complete live capture, failed live replacement, exact offline fallback publication, mismatched-profile retention, first-generation action rejection and `retryLive` recovery, and successful IndexedDB-backed capture metadata without changing the published generation.
3. Add only the minimum fake/injectable storage support needed to test the real store/profile lifecycle, preserving atomic publication and exact artifact validation.
4. Run the focused store/profile tests and production build; update decision and handoff artifacts with the verified behavior, then commit all changes.
