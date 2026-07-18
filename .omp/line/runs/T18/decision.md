# T18 decisions

## Pure extraction shape
Extracted `projectFireQuad(bbox): FireQuadProjection` (quad corners + merc
west/east + lat north/south) instead of, say, three separate helper
functions. One function keeps `setGrid`'s call site a single, obviously
behavior-preserving substitution, and gives unit tests one clean seam to
assert the whole NW/NE/SW/SE + lat-bounds contract in one place — including
the north/south-swap regression the card exists to catch.

## Lifecycle/burning-burned/hidden-tab tests assert via `writeRasterCell`, not hardcoded RGB
Every pixel assertion in `fireLayerLifecycle.test.ts` builds its expected
color by calling `writeRasterCell` on a fresh scratch buffer and comparing
against the layer's actual uploaded buffer — never a literal `[255,236,170]`
style constant (except one `pixels[3] === 255` opacity check, which is a
structural "burning is opaque" fact, not a ramp value). This is deliberately
T17-proof: the card says ramp/texel encoding remains T17's future parity
concern and these tests must "pass unchanged after T17's future texel/shader
redesign." Cross-checking against the live `writeRasterCell` output means a
ramp redesign changes both sides of the comparison together.

## Hidden-tab test drives the real timer/RAF/visibilitychange plumbing, not an idealized model
Read the actual `scheduleFlush`/`onVisibility` implementation before writing
the test: a hidden-tab flush is a `window.setTimeout`, `scheduleFlush` is
coalescing-guarded by `flushQueued`, and `onVisibility` calling
`scheduleFlush()` again while a hidden timer is already in flight is (by
construction) a no-op — the pending timer is what eventually flushes. The
test asserts exactly that real behavior (coalesced scheduling, no upload
until flush, visibilitychange doesn't double-schedule, the eventual flush
reflects every missed update) rather than inventing a different scheduling
model the code doesn't actually implement.

## Real-browser smoke: a dedicated harness page, not the production App/store
Rejected: (a) mocking the real live-provider HTTP endpoints (USGS 3DEP
GeoTIFF, LANDFIRE FBFM40/EVT/CBH rasters, gridMET/NBM moisture) to make the
production store's `live` provider path succeed offline — this is real
engineering (GeoTIFF/GRIB2 byte-accurate fixtures per provider) for a
concern this card doesn't own; (b) seeding IndexedDB with a fabricated
`CompleteProfile` and driving `retryOfflineFallback` — every subsequent
store `rebuild()` (including `captureViewArea`) hardcodes `profile: 'live'`
in `makeSpec`, so a second grid capture would still require the live path to
succeed, making this no simpler than (a) for the "captureViewArea" step the
smoke needs to exercise.
Chosen: a small, additive `e2e/harness/` page that mounts the exact
production `FireRasterLayer` on a real `maplibregl.Map`, driven by a
`SimulationEngine` built from the repo's own existing deterministic
synthetic providers (`uniformElevation`, `uniformFuel`,
`benchmarkDeadFuelMoisture` — the same fixtures every engine/fireLayer unit
test already relies on). Zero production code touched beyond the sanctioned
pure extraction; zero network calls (no basemap tiles either — a flat
background style, since projection correctness doesn't depend on imagery
and a flat background makes pixel assertions unambiguous); real mouse
clicks/drags and a real WebGL canvas readback exercise the actual
GPU/compositor path the unit suite cannot reach.

## Pixel verification: canvas readback via `drawImage`, not `page.screenshot()`
`readCanvasPixel` copies the live WebGL canvas onto a 2D canvas via
`drawImage` and reads exact RGBA bytes via `getImageData` — deterministic,
no PNG-encoding/anti-aliasing noise, and matches the card's own suggested
approach ("canvas readback against the known cell location"). Set
`canvasContextAttributes: { preserveDrawingBuffer: true }` on the harness's
`maplibregl.Map` (harness-only, not a production change) to remove any
implementation-defined ambiguity about whether the drawing buffer survives
past the frame that painted it.

## Assertions are warmth-sum (R+G), not exact ramp bytes
`warmth()` sums the R+G channels and compares against the near-black
background. This catches "fire rendered at the expected screen location" /
"fire did not render there" without encoding `EMBER_RAMP` values into the
E2E spec — same T17-proofing rationale as the unit tests.

## Pan uses a real drag gesture; `stopCamera()` cancels release inertia
A synthetic `mouse.down` -> `mouse.move` -> `mouse.up` drag can trigger
MapLibre's drag-release inertia (camera keeps easing after `mouseup`).
Reading `map.getBounds()` mid-inertia produced a real ~40%-flaky failure in
local runs (bounds captured before the camera settled). Added a
`stopCamera()` harness hook (`map.stop()`) called right after the drag,
before `captureViewArea()` reads `getBounds()`. 5/5 stable after the fix,
0/2 stable before it — verified by deliberately reverting the fix.

## Playwright pinned exact (not `^`), and port/host chosen for isolation
`@playwright/test` pinned to `1.61.1` (task constraint: "keep versions
pinned"). `playwright.config.ts` binds the dev server to `127.0.0.1` (not
just a port) and picks an uncommon port to avoid colliding with unrelated
local dev servers or sibling worktrees during concurrent assembly-line runs.

## Verification note: two real regressions confirmed caught
Mutation-tested by temporarily swapping `south`/`north` destructuring in
`projectFireQuad`: 5 unit tests failed with clear diffs, and the Playwright
smoke failed at "a real map click on the ignition cell must render a bright
fire pixel there" (fire rendered at the mirrored latitude instead). Both
reverted cleanly; full suite green again.
