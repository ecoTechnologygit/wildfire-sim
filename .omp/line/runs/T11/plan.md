# T11 final integrity rework plan

Approach:
- Harden WFIELD production input path: require complete canopy/water properties, pass roughness/friction into sigma solve, replace engine field only after worker result, and retain prior publication on failures.
- Replace constant vertical spacing with terrain-following sigma Jacobian metrics and bracketed 10 m vector interpolation; enforce finite geometry and worker hard 128 MiB allocation cap.
- Require NBM halo coverage plus official raster metadata/hash/content/relationship invariants.
- Bind CompleteProfile wind bytes, manifest input/artifact/provider identities, and strict 25-frame replay through RunManifest and ZIP import/export.
- Add adversarial tests for every validator/replacement boundary and preserve existing T8/T9/T10 paths.

Files likely touched: src/engine/data/{windField.ts,windFieldProvider.ts,nbmGrib.ts,modisLai.ts,landfireCanopyHeight.ts,completeProfile.ts,runManifest.ts,runBundle.ts}, src/engine/workers/windFieldWorker.ts, src/state/store.ts, focused tests.

Verification: focused T11 wind/import/store tests, then `npm run build`; update decision, handoff, verification artifacts and commit all changes.