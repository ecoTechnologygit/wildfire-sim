# T6 review rework plan

1. Inspect the rejected T6 implementation and its focused tests, then trace existing local RNG and factor-gate conventions.
2. Replace the Poisson sampler with a deterministic allocation-free algorithm spanning all valid expected emission rates; add boundary/reference tests.
3. Restore legacy sequential local RNG when spotting cannot run, while retaining a separately derived ember stream; introduce a sibling landing-gate contract and adapt landing gates.
4. Correct the Albini model selection/domain metadata and vectors; make EVT validation exact and fail-closed with immutable legend-backed eligibility provenance.
5. Upgrade typed diagnostics and UI provenance, preserving dual evidence for `both` and allocation-free ring writes.
6. Complete focused engine/provider/store/UI/render behavioral tests, run only those tests, record decisions/handoff, and commit.

Likely files: `src/engine/{engine,spotting,factors,rng,types}.ts`, `src/engine/data/landfireEvt.ts`, relevant focused tests, `src/state/store.ts`, `src/ui/{fireLayer,panels/SimulationPanel}.tsx`, and run artifacts.

## Completion
Implemented the allocation-free large-λ sampler, legacy local stream restoration, sibling landing gate, constrained Albini metadata/vectors, strict EVT request validation, typed provenance/reason storage, selected-source UI event evidence, and focused behavioral tests. Focused suite passed: 13 tests in 4 files; `npx tsc --noEmit` passed.
