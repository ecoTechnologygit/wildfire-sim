# T14 — FIRE OUTPUTS display mode: handoff

- `SimGrid.headFireRosMPerMin`/`firelineIntensityMWPerM` are write-once via a
  NaN sentinel — never add a second write site in engine.ts Phase 2, and
  never "helpfully" overwrite them elsewhere; `resetFires()` is the only
  reset path (NaN-fill).
- `writeRasterCell(engine, index, mode, ..., fireOutputQuantity)` early-
  returns for `mode === 'outputs'` *before* the Burning/Burned precedence —
  that's intentional (outputs must color already-ignited cells regardless of
  current CellState). Don't move fire-state checks above it.
- All five quantities' exact-value logic lives in ONE place —
  `src/ui/fireOutputsLayer.ts`'s `fireOutputValue`/`fireOutputValuesAt`.
  Raster color, Legend ramp/hover, and GeoJSON export all call through it;
  don't reimplement the arrival/duration/flameLength derivations elsewhere.
- Ramp domains (`domainMaxFor`) are visualization-only fixed ceilings with
  clip-to-top-color beyond them — exact values are always available via
  hover/export regardless. If a future task wants a dynamic/adaptive domain,
  it needs a new mechanism (current fireLayer incremental-paint architecture
  has no per-tick full-grid scan to hang it off).
- `exportFireOutputsGeoJSON()`/hover actions follow the
  `exportEnsembleManifest`/`exportDetectionSnapshot` precedent: store-level
  only, no UI download button exists for any of the three today.
- T7 (historical replay) is still blocked/unbuilt; this card only guarantees
  the arrival export is a stable documented contract for it to later
  consume — no scoring code was touched.
