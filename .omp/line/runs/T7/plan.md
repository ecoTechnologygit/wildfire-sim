# T7 rework plan — pin lawful GeoMAC fixtures and wire offline validate

Folds the dead predecessor's plan; its source research (GeoMAC via Wayback, Hirz/Delta,
license evidence hash) is carried in the dispatch dossier and is verified, not repeated.

## Source decision (human-authorized alternative)
Observed progression truth: USGS GeoMAC per-incident timestamped perimeter shapefile
archive (rmgsc.cr.usgs.gov, decommissioned), preserved byte-exact in Wayback `id_`
captures. US Government work (USGS product): FGDC metadata declares
`Access_Constraints: None` / `Use_Constraints: None`. Incidents: Hirz Fire
2018-CASHF-001223 (training), Delta Fire 2018-CASHF-001444 (held-out), both 2018
Shasta–Trinity NF, Northern California Douglas-fir country.

## Steps (commit after each)
1. Commit this plan over the predecessor's uncommitted edit.
2. Source-neutral schema rename: `egpIncidentId` → `incidentId`, drop the EGP portal
   check, provenance gains explicit `source` + per-artifact archival capture fields;
   update manifest validation messages + tests.
3. Acquire and commit raw artifacts under `src/engine/__fixtures__/historical/`:
   license-evidence capture (perimeters_dd83_METADATA.htm, sha256 268548…), 3 Hirz +
   3 Delta perimeter zips from Wayback `id_` captures (verify against dossier
   size/hash prefixes; enumerate 3rd Delta zip via CDX), plus engine-input captures
   (3DEP F32 GeoTIFF, LANDFIRE LF2016 FBFM40 GeoTIFF, gridMET fm100 NCSS subset,
   Open-Meteo ERA5 archive JSON) per incident. Record full sha256 + acquisition
   metadata in `sources.json` per incident.
4. Committed prep script (`scripts/prepareHistoricalFixtures.ts`, esbuild-run)
   deterministically reduces raw → derived per-cell arrays (elevation f32, fuel u8,
   moisture f32 ×3 via the repo's own Nelson/gridMET code) + manifest observed
   geometries (shapefile NAD83 lon/lat → local equirectangular grid metres) +
   constant EnvironmentState (windowed reduction of archive weather). Grid:
   Hirz 60 m, Delta 120 m, tick 1 min (snapshot times are whole minutes from
   CAL FIRE ignition; per-timestamp offsets share no useful GCD).
5. `scripts/validate.ts` (esbuild-bundled, `npm run validate`): offline; verify every
   committed sha256, validate manifests + separation, rasterize observed truth, run
   the ordinary SimulationEngine replay, score, enforce committed held-out ratchet;
   machine JSON to stdout + human summary; exit 1 on any independent bound violation.
6. Seed baseline: run held-out once, commit `ratchet.json` (fixture hashes + measured
   scores + tolerances) as the documented explicit initial baseline.
7. Tests: renames, committed-fixture integrity (hashes/manifest/separation), ratchet
   failure paths already covered; run focused validation suite + `npm run validate`.
8. RUN_DIR decision.md (source choice, license evidence, grid budget), handoff.md.

## Files to touch
- src/engine/validation/{types,manifest,report}.ts (+ ratchet messages if EGP-named)
- src/engine/__tests__/validation/historicalReplay.test.ts (+ fixture integrity)
- src/engine/__fixtures__/historical/** (new)
- scripts/{validate.ts,run.mjs,prepareHistoricalFixtures.ts}; package.json
- .omp/line/runs/T7/{plan,decision,handoff}.md

## Test plan
- `npx vitest run src/engine/__tests__/validation` green.
- `npm run validate` offline green from committed bytes; tamper → fail; ratchet
  violation path exercised by test.
