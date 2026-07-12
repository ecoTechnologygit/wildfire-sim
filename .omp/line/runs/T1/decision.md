# T1 decision

Rework #2 completes the field-only cutover by deleting `SimulationEngine.setEnv` and the engine's `ConstantEnvironmentField` import. The only runtime replacement API is now `setEnvironmentField`; MANUAL callers explicitly construct the constant field at their ownership boundary.

The spatial behavior regression ignites the humid western and dry/windy eastern regions simultaneously, runs the production wind and ambient-RH implementations through one composite observation factor, and uses a fixed seed plus spread tuning to assert the exact resulting neighbor ignition footprints: none in the humid west and the east neighbor in the dry/windy east. This outcome oracle still retains source sample/vector call-count assertions. A global sample, representative-weather substitution, lost RH effect, or lost wind anisotropy changes the fixed result.

The MANUAL regression now runs the shipped factor composition with a `ConstantEnvironmentField`, fixed seed, ignition, and twelve-step action sequence. It asserts exact final statistics and FNV-1a state hash `99d05378`, rather than comparing two engines that could share the same bug.

StatusBar selects `weatherSampleLabel` directly from the store and renders it in the convergence-risk label. Its focused server-render test observes both `CONVERGENCE RISK · ACTIVE-FRONT MAX` and `CONVERGENCE RISK · GRID CENTER` alongside their risk values, so missing or swapped provenance fails at the user-visible boundary.

Rejected alternatives: retaining the scalar mutator as a convenience shim; asserting only production multiplier sets; comparing duplicate MANUAL engines; or relying on EnvironmentPanel coverage to imply StatusBar provenance.

Evidence: 39 tests passed across the five T1-focused engine/store/UI suites; `tsc --noEmit` passed with no diagnostics.
