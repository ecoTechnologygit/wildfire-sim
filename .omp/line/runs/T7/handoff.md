# T7 handoff

- Validation core is under `src/engine/validation/`; it is pure except `runHeadlessReplay`, which uses `SimulationEngine` directly.
- `npm run validate` is deliberately offline and currently exits 1 with stable JSON because no compliant EGP catalog is committed.
- Exact blocker: `https://egp.wildfire.gov/egp/data/` says catalog access requires NIFC AGOL login and licenses are only “Primarily public domain”; no public item gives two stable, downloadable Northern California Douglas-fir progression records with explicit redistribution terms.
- Do not add a provisional, synthetic, or final-perimeter fixture. Obtain public EGP dataset/item URLs, stable incident IDs, explicit license URLs, recorded progression timestamps, and redistributable input artifacts first.
- Once sourced, add immutable manifests and file hashes; invoke `validateHistoricalReplayManifest`, `validateFixtureSeparation`, `runHeadlessReplay`, `scoreTimestampedReplay`, and `evaluateHeldOutRatchet`.
- Baseline proposals must use `proposeTightenedHeldOutRatchet`; it rejects relaxed independent bounds and fixture-hash drift.
