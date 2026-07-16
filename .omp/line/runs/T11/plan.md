# T11 implementation plan

Approach:
- Inspect landed provider/profile/store/engine contracts and add additive, immutable wind-field data contracts.
- Implement strict direct-NBM, MODIS LAI, and LF2022 canopy import validators that fail closed without source bytes/metadata.
- Implement Floors/Raupach forest/nonforest/water roughness derivations and a deterministic neutral mass-consistent terrain solver in TypeScript, with a dedicated Worker entrypoint and synchronous testable core.
- Integrate prepared wind provider through existing profile/provider seams, preserving raw NBM as comparison-only and one existing WAF path.
- Add focused deterministic vectors, validation, worker/integration, horizon/recovery, and provenance/UI tests as APIs permit.

Files likely touched: src/engine/data/{nbmGrib,modisLai,landfireCanopyHeight,windField,providers,completeProfile,runManifest}.ts; src/engine/workers/windFieldWorker.ts; src/engine/{engine,types}.ts; src/state/store.ts; targeted tests; UI disclosures.

Test plan: run focused Vitest files for new validators/solver/worker plus existing touched engine/store/UI tests, then `npm run build`.
