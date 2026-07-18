# T12 decisions

- **simSeed applied at every RNG derivation site, not just `this.rng`.** The addressed
  local-when-spotting-active path (engine.ts:454) derives from `grid.seed` directly (not
  `deriveSeed(seed,0)`), and it's conceptually the same "local proposal" phase as `this.rng`. Keying
  it off `simSeed` too keeps identity separation total: every simulation-randomness path (not just the
  two literally named in evidence) is member-varying, terrain/input identity is member-invariant.
- **Ensemble members reuse `factors: []`, matching the live store's own convention** (store.ts always
  passes an empty factor list) — this is exact fidelity to the live physics path, not a simplification.
- **Crown (CBH) is excluded from the member snapshot.** Constraints explicitly enumerate the snapshot as
  elevation/fuel/moisture×3/evt + weather; CBH is diagnostic-only and non-blocking for `runnable`. Members
  simply run with `crownStatus: 'unavailable'`, which doesn't affect spread or ignitionTick.
- **Terrain wind reuse, not re-decode.** The live in-memory `WindFieldSeries` object (already validated
  and hash-bound into the run manifest) is passed straight into the snapshot and structurally cloned to
  workers — no need to touch `runBundle.ts`'s decode path (explicitly untouched) or reconstruct from raw
  bytes. This is both simpler and a strictly-in-memory, no-network operation, satisfying "never provider
  re-fetch in workers."
- **Aggregate raster rendering uses a native MapLibre `canvas` source**, not a cloned custom-WebGL
  `CustomLayerInterface` (FireRasterLayer's per-tick incremental shader pattern). The ensemble overlay only
  repaints on Run completion / layer switch — full-repaint, not per-frame — so MapLibre's built-in
  reprojection is the right, far simpler tool; duplicating ~400 lines of shader code for a different
  rendering cadence would be the "second convention" anti-pattern in spirit, just spelled differently.
- **Ignition markers are plain MapLibre GeoJSON circles**, not part of the fire raster. Placement/removal
  toggles a store array of flat cell indices, gated on the same burnable-fuel predicate `engine.ignite()`
  uses — read-only inspection of the published engine's grid, never a call to `engine.ignite()` itself,
  so the live engine state is untouched while composing a scenario.
- **`cellCenterLngLat` added to `SimGrid`** as the exact geometric inverse of the existing `lngLatToCell`
  — small, symmetric, in-blast-radius addition, not a parallel ad hoc coordinate-math helper in UI code.
- **EnsembleManifest schema hand-rolled (not derived from RunManifest.ts)**, mirroring its exactKeys /
  canonicalJson / sha256-truncated-id style via new local helpers, since `runManifest.ts` is explicitly
  untouched. `runManifestSha256` is a *separate* field (full 64-hex sha256 of canonical bytes) from the
  manifest's own truncated `id`, so replay verification doesn't depend on truncation collisions.
- **Rail panels get one read-only status banner (SimulationPanel), not per-control disabling.** The
  generation-swap invalidation (`invalidateEnsembleOnGenerationSwap`) already makes any live-panel mutation
  during Ensemble mode safe-by-construction (it exits the mode and clears the scenario with a clear
  message) — the acceptance criteria don't require rail controls to be inert, only that panels stay
  contextual/read-only in spirit, which the banner communicates without touching working live-mode code
  paths (lower regression risk than gating a dozen existing actions).

## Alternatives rejected
- Re-deriving member seeds at replay time from the recorded rule instead of storing the resolved list —
  rejected per decided text ("replay uses recorded ticks verbatim... survives rule changes").
- Streaming/approximate quantiles — explicitly PROHIBITED (byte-identity AC); full Uint16-compacted
  per-member arrival arrays are held in memory instead.
