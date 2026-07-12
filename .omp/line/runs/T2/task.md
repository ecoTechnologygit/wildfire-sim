# T2 — Accept Open-Meteo model-grid coordinate snapping

status: building · rework: 0 · created: 2026-07-12T02:04:28.296Z

## Spec

# Accept Open-Meteo model-grid coordinate snapping

## Goal
Make FETCH LIVE work against the real Open-Meteo multi-location response. Open-Meteo returns forecast model-grid coordinates rather than exact requested lattice coordinates; ordered successful responses must populate requested lattice slots by response order while retaining defensive payload validation. Show the actual error text in the Environment panel when a fetch fails.

## Evidence
A live request for the default bbox returns HTTP 200 and 25 locations, but requested location 0 `(39.708101, -121.675116)` is echoed as model-grid location `(39.713154, -121.661410)`. Current `assertLocation` rejects it with `Open-Meteo location 0 does not match a requested lattice slot` because its 0.001° exact-echo assumption is false.

## Acceptance criteria
1. A recorded fixture shaped from the real default-bbox response (coordinates snapped by the forecast model grid) parses and activates an `OpenMeteoEnvironmentField` without weakening timeline, unit, current-time, value-range, or batch-cardinality checks.
2. Response array order is the mapping contract for the batched requested coordinates; requested regular-lattice coordinates remain the interpolation geometry. Returned coordinates must be finite, geographically valid latitude/longitude values, but duplicate/model-snapped coordinates are not rejected as malformed solely because they are not one-to-one exact echoes.
3. Tests remove the invalid exact-coordinate/duplicate/reorder assumptions and add coverage for model-grid snapping, non-finite/out-of-range returned coordinates, malformed/partial batches, and retained strict time/unit/value validation.
4. Environment panel renders the concrete `weatherError` message visibly along with the manual-controls fallback, rather than exposing it only as a title tooltip.
5. Focused tests and TypeScript/Vite gates pass; a real-network smoke request for the default bbox reaches parsing successfully (network smoke is evidence, not a deterministic test dependency).

## Constraints
- Do not infer or fabricate sub-grid resolution: values are still associated with requested lattice sample positions for interpolation, while provenance remains Open-Meteo model output at approximately model resolution.
- No retries, proxy, key, or server component.
- Keep fetch failure non-destructive and manual mode available.
- Do not weaken strict 168-hour timeline, timestamp, unit, numeric, or cardinality validation.

## Pointers
- `src/engine/data/openMeteo.ts` — returned-coordinate validation/mapping
- `src/engine/__tests__/openMeteo.test.ts` — real-shaped snapped-coordinate fixture and defensive tests
- `src/ui/panels/EnvironmentPanel.tsx` — visible error detail
- focused UI test if needed

## Blast radius (predicted)

- src/engine/data/openMeteo.ts
- src/engine/__tests__/openMeteo.test.ts
- src/ui/panels/EnvironmentPanel.tsx
- src/ui/__tests__/
