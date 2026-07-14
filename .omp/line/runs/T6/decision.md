# T6 decisions

1. **Spotting is a proposal layer, not a spread factor.** Local Rothermel remains the only local ROS calculation. The engine receives the typed Byram intensity from that same calculation and generates nonlocal candidates after local proposals, avoiding a second surface-fire model or a factorized transport shortcut.
2. **EVT failure is fail-closed only for spotting.** LF2024 EVT is a mandatory 30 m S16/nodata/georeferenced eligibility companion when spotting is enabled. Its fetch/decode/coverage failure reports `unavailable`, produces no fallback eligibility, and leaves established local spread runnable.
3. **Eligibility is immutable and ecological-group scoped.** The allowlist contains only versioned official-description entries that name Douglas-fir as dominant/co-dominant. All other classes are `UNCALIBRATED` and produce zero candidates; the UI says `GROUP-LEVEL ELIGIBILITY`, never species observation.
4. **Determinism comes from addressable streams and a dual-order frozen frontier.** Local draws are derived from seed/tick/source/target without allocating a stream. The existing burning-front order remains the one and only environment sampling order; exact source samples are cached for the sorted frozen ember traversal, whose candidate streams derive solely from seed/tick/source. Thus compatibility sampling and ember traversal-order invariance coexist.
5. **Transport is deliberately bounded and disclosed.** Wickramasinghe’s 3.22 pieces MW⁻¹ s⁻¹ emission uses `cellSizeM` as active front length. RandomFront 2.3 is sampled once by inverse-CDF conditional truncation on `[0, Albini Dmax]`; invalid inputs reject diagnostically. The 2 mm spherical radius is visibly and persistently labelled `RESEARCH-ONLY · SPHERICAL-PROXY` because the cited Douglas-fir brands are predominantly cylindrical.
6. **Diagnostics retain auditability without unbounded history.** The typed 4,096-slot ring deterministically overwrites its oldest event. The grid stores last local/ember/both attribution and ember source; rendering retains fire-state precedence while visibly marking ember/both fresh fires.

7. **EVT readiness gates only its mechanism.** Required elevation, fuel, moisture, and factors still determine whether the engine runs. EVT starts after fuel is available and stays `loading`/`unavailable` without delaying that readiness; candidates remain impossible unless its complete eligibility raster reaches `ready`.

## Alternatives rejected

- A synthetic eligibility/rate/distance fallback: prohibited because it would make an uncalibrated source look physical.
- Mutating fire state while iterating sources: rejected because it makes same-tick conflicts and ordering decide attribution.
- A global shared ember RNG: rejected because local/future random consumers could perturb replay.
- Treating EVT or FBFM fuel groups as direct Douglas-fir observations: rejected because neither is per-pixel species evidence.
