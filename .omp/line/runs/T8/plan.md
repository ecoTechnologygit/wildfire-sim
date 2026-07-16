# T8 final bounded rework plan

1. Trace every public engine state mutation and the store’s private/published generation transitions, then add one engine-visible publication lifecycle guard that supersedes replaced generations while leaving private preparation possible.
2. Preserve cancellation only for the same intact retained generation, and add direct-engine-reference tests covering replacement, failure recovery, and all equivalent public mutators.
3. Trace captured profile manifests through the production IndexedDB offline fallback path, carry verified input identities/timelines into private generation construction, and assert exact replay publication metadata plus byte-identical artifacts.
4. Run only the focused lifecycle/profile tests and production build, then record the final decision and handoff and commit all code, tests, and run artifacts.
