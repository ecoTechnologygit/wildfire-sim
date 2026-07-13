# Repo map

Entry points, key modules, where things live. Orchestrator: fill this on first run,
refresh when structure shifts. Keep under ~150 lines.

- App/bootstrap: `src/main.tsx`, `src/App.tsx`; global UI styling under `src/styles/`.
- Simulation orchestration: `src/state/store.ts`; map/render invalidation events in `src/state/events.ts`.
- Engine core: `src/engine/engine.ts`; domain contracts/defaults in `src/engine/types.ts`; typed-array geography in `src/engine/grid.ts`; factor registry/context in `src/engine/factors.ts`.
- Surface spread physics: `src/engine/rothermel.ts`; non-physical probability-gate registry/context in `src/engine/factors.ts`.
- Public inputs: `src/engine/data/`; mandatory USGS 3DEP elevation in `usgs3dep.ts`, LANDFIRE fuel in `landfire.ts`, Open-Meteo environment field in `openMeteo.ts`, provider contracts in `providers.ts`, source catalog in `sources.ts`.
- UI: map/rendering in `src/ui/MapView.tsx`, `src/ui/fireLayer.ts`, and `src/ui/elevationLayer.ts`; exclusive base/fuel/elevation mode and legends in `src/ui/Legend.tsx`; controls/panels under `src/ui/controls/` and `src/ui/panels/`; status/readiness in `src/ui/StatusBar.tsx`.
- Focused tests: `src/engine/__tests__/` for engine/data/state behavior and `src/ui/__tests__/` for observable UI contracts.
- Deterministic gates: TypeScript/Vite build and Vitest scripts defined in `package.json`.
