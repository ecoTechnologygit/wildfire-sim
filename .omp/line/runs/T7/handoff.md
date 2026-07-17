# T7 handoff

- Fixtures live under `src/engine/__fixtures__/historical/`: `index.json` →
  {hirz-2018 training, delta-2018 held-out}, each with raw/ (verbatim source
  bytes + acquisition.json), derived/ (engine arrays), manifest.json.
- `npm run validate` is fully offline: verifies every committed hash, replays
  the ordinary SimulationEngine, scores IoU/boundary/arrival, enforces
  `ratchet.json` (held-out only). Machine JSON on stdout, summary on stderr.
- Rebuild fixtures with `node scripts/run.mjs scripts/prepareHistoricalFixtures.ts`
  — offline and byte-reproducible while raw/ captures exist; deletes nothing.
- Baseline changes: `scripts/seedHeldOutBaseline.ts` refuses to overwrite;
  tighten via `proposeTightenedHeldOutRatchet` and update `RATCHET.md`.
- Manifest schema is source-neutral (`incidentId`, per-source provenance);
  geometries are GeoJSON-style multi-ring with even-odd rasterization.
- GeoMAC timestamps: filename time == DBF `perDatTime`, declared Etc/UTC;
  both recorded per observation.
- Held-out v1 skill is honestly low (macro IoU 0.0113); do not "fix" by
  loosening bounds — improve the model, then tighten via the reviewed path.
