# T1 decision

The engine now requires `environmentField`; there is no scalar `EngineOptions.env`, constructor branch, or compatibility test. MANUAL and LIVE therefore share one execution path. Store rebuilds explicitly construct `ConstantEnvironmentField` from the current representative sample or `DEFAULT_ENV`.

Open-Meteo parsing treats batch order as part of the contract. Each response coordinate must match the flattened requested lattice slot within 0.001°, which admits API decimal rounding but rejects duplicates, wrong points, and reordering. A valid forecast has exactly 168 canonical ISO-minute timestamps, each exactly one hour after the previous timestamp, and every location must share that timeline. Current and hourly units are checked independently before activation.

Manual edits increment the weather request token before installing their constant field, so an older async success or failure cannot mutate later user state. The engine owns `representativeSample`: setting/replacing a field, resetting, extinction, and no-fire steps copy grid-center weather and mark it accordingly; only the existing burning-source risk pass can mark an active-front sample. This keeps fetch-while-burning and ignition-before-first-step labels truthful without a second scan.

Wind and moisture factor views derive `sourceMode` from `environmentMode`; their source names still advertise the Manual/Open-Meteo-capable inputs. This follows the existing dynamic fuel provenance pattern while making the store state directly observable by the panel.

The engine converts source-local meteorological direction to a toward-vector immediately after its single field sample. Two scalar components live on the step-owned `InfluenceContext`; `windFactor.influence` only performs a dot product and exponential per attempt. No per-attempt object is created, representative risk remains `computeRiskScore` scalar work, and source preparation is verified through sample and trigonometric call counts.

Focused tests exercise invalid/truncated/non-hourly timelines, ordered coordinate alignment, both unit groups, deferred action precedence, representative labels across non-tick transitions, dynamic factor modes, field-only determinism, real production wind and RH influence divergence, one sample/vector preparation per source, and 350°↔10° spatial bilinear wrap. Verification: 37 focused tests passed across four touched suites, and `tsc --noEmit` passed without diagnostics.

Rejected alternatives: preserving the scalar constructor shim; accepting count-only batches; inferring label provenance from burning-cell count; recomputing trigonometry per neighbor; and adding a second active-front scan.
