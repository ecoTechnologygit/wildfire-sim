# T6 final rework plan

1. Inspect the current committed T6 implementation and reviewer-rejection evidence, then trace the local Rothermel call graph and existing spotting/provider tests.
2. Split local ROS computation from typed Byram result construction so per-neighbor local spread remains scalar and allocation-free, while once-per-source spotting retains the typed result.
3. Add deterministic, behavior-level tests for the reviewer’s missing RandomFront, EVT decoder/rejection, landing, attribution, replay, and traversal-order contracts using the existing Vitest conventions.
4. Run the focused T6 tests and production build, update decision/handoff artifacts with the completed design and evidence, and commit the complete rework.
