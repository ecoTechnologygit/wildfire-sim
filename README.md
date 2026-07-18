# emberline

A reference wildfire spread simulator: a probabilistic cellular automaton
driven by the Rothermel (1972) surface-fire model on Scott & Burgan FBFM40
fuel beds, with a 3-D mass-consistent terrain wind solve, a Nelson/NFDRS4
dead-fuel-moisture pipeline, diagnostic-only Van Wagner crown-fire
initiation, and research-only Albini ember spotting. Public inputs
(USGS 3DEP elevation, LANDFIRE fuel/vegetation, Open-Meteo weather, NASA
FIRMS active-fire detections) drive it wherever wired; every run's inputs,
provenance, and fallback state are captured in a manifest bound into every
exported run bundle.

This file is intentionally thin and stable — it makes no methodology
claims. The single source of truth for what is implemented physics, what is
a labeled heuristic, what is planned, and what the data-source licenses and
benchmark results are is **[docs/MODEL_CARD.md](docs/MODEL_CARD.md)**.

## Quickstart

```
npm install
npm run dev              # local dev server (Vite)
npm run build             # typecheck + production build
npm test                  # Vitest unit/integration suite
npm run validate          # offline historical-fire replay validation harness
```

`npm run validate` replays two byte-pinned USGS GeoMAC historical fires
entirely offline and enforces a committed accuracy ratchet — see
[docs/MODEL_CARD.md §7–8](docs/MODEL_CARD.md#7-benchmark) for what it
measures, what the current scores are, and how to reproduce a run
(export → import replay, and the full `npm run validate` walkthrough).

## Further reading

- **[docs/MODEL_CARD.md](docs/MODEL_CARD.md)** — implemented physics
  (equations + units), full bibliography, implemented-vs-planned status,
  labeled heuristics and known limits, data-source licensing/coverage/
  freshness/fallback semantics, determinism boundaries, the historical
  benchmark, and how to reproduce a run.
- **[CITATION.cff](CITATION.cff)** — how to cite this software.
