# T4 rework #2 plan

## Approach
1. Enforce the complete CDF-1 boundary before raster reads: exact packing-attribute type/cardinality, geographic axis ranges, and pairwise aligned variable-extent non-overlap. Add byte mutations for each rejection.
2. Commit a deterministic fixture and provenance record matching the real gridMET NCSS response's fixed-layout CDF-1 metadata (`numrecs = 0`), then drive both the decoder and live provider from that layout.
3. Replace the generalized perimeter with an authoritative, versioned, adequate-resolution contiguous-US source-domain geometry; apply the gridMET-cell collar to the same geometry and test immediate coastal/international inside/outside and collar crossings.
4. Reduce NBM coordinate identity tolerance to the documented API rounding envelope relative to the named NBM grid, require every edge-inclusive target center exactly once, and test equality plus just-inside/outside latitude and longitude boundaries.
5. Preserve decoded gridMET newest-day metadata through stale rejection, make missing-corner errors class/source specific, and defend both through natural provider paths.
6. Canonically validate schema-2 snapshot IDs from requested time and both retained payload hash prefixes; test independent time/grid/NBM mutations. Inspect actual fake-IndexedDB payload keys across shared and final transactional deletion.
7. Coalesce replay grid replacement into exactly one full render repaint/upload while retaining exactly-one class invalidation and incremental tick uploads; add a store-to-render integration assertion.

## Expected files
- `src/engine/data/{gridmet,openMeteoMoisture,liveDeadFuelMoisture,moistureStorage}.ts`
- `src/state/store.ts` and render integration only where needed
- focused fixtures/tests under `src/engine/__tests__` and `src/ui/__tests__`
- `.omp/line/runs/T4/{plan.md,decision.md,handoff.md}` plus endpoint/geometry reference evidence

## Focused verification
Run only changed T4 decoder/provider/storage/store/render test files and `npm run build`. Mutations must fail before reads; the captured-layout fixture must decode and prepare live data; geographic/snap thresholds must exercise equality and immediate boundaries; actual IndexedDB stores must expose zero final orphan blobs; replay must produce one full repaint/upload while ordinary ticks remain incremental. No formatter, linter, or project-wide suite.
