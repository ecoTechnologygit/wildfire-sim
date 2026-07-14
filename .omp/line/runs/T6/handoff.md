# T6 final gate-repair handoff

- `SimulationEngine.dispose()` is the generation boundary for provider-owned async work; store rebuilds call it before creating the replacement.
- `LayerProvider.dispose` is optional, but any abortable background provider must implement it.
- LF2024 EVT remains non-blocking for ordinary readiness; disposal aborts its fetch and clears its timeout.
- Live dead-fuel moisture shares one abort signal across its gridMET and NBM fetches and aborts both on disposal.
- Store readiness tests dynamically reload the singleton because adjacent store tests intentionally use different provider mocks.
- Ordered reproduction: `npx vitest run src/engine/__tests__/storeWeather.test.ts src/engine/__tests__/storeReadiness.test.ts`.
