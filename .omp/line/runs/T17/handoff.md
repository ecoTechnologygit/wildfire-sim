# T17 handoff — INCOMPLETE, stopped on request budget

Done and verified (tsc clean, 394/394 tests green): ring version-gated snapshots
(crown.ts/spotting.ts/store.ts), instance-held InfluenceContext (engine.ts, see
decision.md for the non-enumerable-getter gotcha — do not "clean up" it to
`enumerable: true`, it reintroduces a ~20x test-suite slowdown), reusable ember RNG
(rng.ts MulberrySequence), and engine.ignitedCells/engine.retiredCells live views.

NOT done: fireLayer.ts renderer redesign (GPU-age/texel work, upload-counter,
prevBurning removal), benchmark script, and new dedicated unit tests for the above
(ring-version gate, ctx-overwrite, changed-cells exactness). T18's
fireLayerLifecycle.test.ts was read and analyzed in depth — see decision.md-equivalent
reasoning that should be re-derived by whoever picks this up: its exact-byte
`texImage2D`/`texSubImage2D` payload assertions structurally require the CPU-composited
RGBA pipeline (`writeRasterCell`/`this.pixels`) to remain the literal upload payload, which
conflicts with the card's literal "texture stores per-cell DATA texels" design — the
renderer efficiency win achievable without breaking T18 is: (a) replace the `prevBurning`
scan with `engine.retiredCells` directly, (b) byte-diff dirty-row tracking so a
still-burning cell whose ramp bucket hasn't changed this tick isn't re-marked dirty/
re-uploaded, keeping CPU repaint of the live frontier (required by T18) but cutting GPU
upload bytes on a smoldering front. This was reasoned through but never implemented.
