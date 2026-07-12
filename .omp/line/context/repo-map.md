# Repo map

Entry points, key modules, where things live. Orchestrator: fill this on first run,
refresh when structure shifts. Keep under ~150 lines.

- App/bootstrap: `src/main.tsx`, `src/App.tsx`; global UI styling under `src/styles/`.
- Simulation orchestration: `src/state/store.ts`; map/render invalidation events in `src/state/events.ts`.
- Engine core: `src/engine/engine.ts`; domain contracts/defaults in `src/engine/types.ts`; typed-array geography in `src/engine/grid.ts`; factor registry/context in `src/engine/factors.ts`.
- Spread factors: `src/engine/factors/{fuel,moisture,slope,wind}.ts`, registered by `src/engine/factors/index.ts`.
- Public/synthetic inputs: `src/engine/data/`; LANDFIRE fuel in `landfire.ts`, Open-Meteo environment field in `openMeteo.ts`, provider contracts in `providers.ts`, source catalog in `sources.ts`.
- UI: map/rendering in `src/ui/MapView.tsx` and `src/ui/fireLayer.ts`; controls/panels under `src/ui/controls/` and `src/ui/panels/`; status/readout in `src/ui/StatusBar.tsx`.
- Focused tests: `src/engine/__tests__/` for engine/data/state behavior and `src/ui/__tests__/` for observable UI contracts.
- Deterministic gates: TypeScript/Vite build and Vitest scripts defined in `package.json`.
