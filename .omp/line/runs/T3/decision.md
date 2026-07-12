# T3 decision record

## Provider and atomicity
The 3DEP request expands the target bbox by one target cell on every side and requests `cols+2 × rows+2` pixels, capped at 2048 per dimension. This collar makes the strict four-pixel bilinear neighborhood available even for boundary target centers while retaining the returned GeoTIFF extent as the only sampling authority. The provider decodes to a temporary typed array, validates every neighborhood and result, and performs one `grid.elevation.set` only after 100% coverage succeeds. Missing, nodata, nonfinite, outside, incompatible-unit, and malformed-content cases all reject; no previous or generated elevation is available to restore.

## Readiness ownership
`SimulationEngine` owns the low-level readiness gate and waits with `Promise.allSettled`, so every configured provider/factor preparation settles before success and direct `ignite`/`step` calls fail closed. The store adds a generation token, immediate grid replacement, timer shutdown, current-engine callback checks, actionable loading/error state, and retry by clean rebuild. This duplicates the guard intentionally at the public state boundary and engine boundary so UI, map, keyboard, timer, and direct engine paths cannot diverge.

## Display and cache
One `displayMode` union replaces the overlay boolean. Requested elevation remains selected across rebuilds, but its color cache is cleared and the renderer emits transparent base-data pixels until the current engine is ready. A ready generation computes min/max and one reusable RGBA buffer from the untouched Float32 model array. The fixed Viridis table is expanded once at module initialization; per-cell frame painting only copies cached bytes, while burning and burned branches execute before every data-mode branch.

## Alternatives rejected
- Exact-bbox/no-collar export: boundary centers cannot satisfy the explicit complete-neighborhood rule.
- Server-rendered elevation visualization or a second request: it could diverge from model values and violates the one-request/cache contract.
- Promise race/fail-fast readiness: it could report final state before LANDFIRE or another provider disclosed its outcome.
- Preserving the previous grid or generated fill on error: it makes an apparently runnable grid consume unverifiable terrain.
