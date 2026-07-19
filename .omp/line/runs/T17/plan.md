# T17 plan (as executed, partial)

1. Ring versioning on CrownEventRing/EmberEventRing + store.ts snapshot() wiring — DONE.
2. Instance-held InfluenceContext reuse in engine.ts step() — DONE (required an
   unplanned deep-dive into a test-toolchain-specific perf pathology; see decision.md).
3. Inline/reused ember RNG (MulberrySequence) — DONE.
4. ignitedCells/retiredCells engine live views — DONE.
5. fireLayer.ts renderer redesign — NOT STARTED (scoped, see handoff.md).
6. Benchmark script + decision.md numbers — NOT STARTED.
7. New targeted tests (ring version gate, ctx overwrite, changed-cells exactness,
   texel/upload mechanics) — NOT STARTED.

Stopped after item 4 on an explicit request-budget interjection; yielding partial,
verified, honestly-scoped work rather than fabricating the remainder.
