# T8 rework plan

1. Make store publication await the full required provider barrier (`engine.ready` and `engine.spottingReady`) before creating a manifest or replacing the published generation; preserve a previous published run on either failure.
2. Model manual and fetched Open-Meteo weather as immutable, generation-scoped selections. Build a private replacement for either selection rather than calling `setEnvironmentField` on a published engine.
3. Replace status-detail provenance with typed source identities, modes, and valid-time records in the run manifest and complete-profile manifest. Persist the chosen weather source and profile/fallback identity, then render all captured timestamps.
4. Extend focused store/profile/UI tests with deferred EVT success/failure, weather replacement isolation, capture/storage failure, profile compatibility/integrity, recovery actions, and provider completion order.
5. Run only the focused Vitest files and the production build, record the decision/handoff, and commit the complete change.