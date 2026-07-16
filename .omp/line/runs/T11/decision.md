# T11 final bounded rework decision

Scope: the human-authorized seven reviewer items from review #3, nothing else. All landed
T8/T9/T10 contracts and the accepted parts of 54ae7155 are preserved.

1. Wind artifact identity lives in one place: `runBundle.encodeWindSeries` / `windFrameHash`
   serialize horizon bounds and all 25 canonical frame hashes; `decodeWindSeries` requires and
   re-verifies them unconditionally, plus the manifest binding when present. The store reuses the
   same helpers, so manifest, artifact, and decode can never disagree on hash computation.
2. Production terrain-wind selection carries raw trusted-decoder captures; the provider itself
   runs `validateNbmCapture`, `validateModisLaiImport`, and `validateLf2022CanopyHeight`
   fail-closed inside `fill`, derives its raw audit artifacts from the validated captures, and
   accepts only official HDF/GeoTIFF/GRIB2 content types (generic binary/octet-stream rejected).
3. `mapNbmFrameToBoundary` is geographic: target mesh cell centres are located by lat/lng in the
   halo-padded source lattice with cell-centre registration; index scaling is gone and the halo
   margin is enforced at mapping time as well as capture validation.
4. `forestRaupachRoughness` implements Floors WES Eq. 5–8 / Raupach 1994 verbatim
   (c_d1=7.5, C_S=0.003, C_R=0.3, γ_max=0.3, Ψ_h=0.193, λ=LAI/2) with documented constants and
   validity bounds; equation-vector tests pin exact expected values including the uncapped-γ branch.
5. Surface properties are per frame: friction velocity/log-law/Charnock derive from each frame's
   own boundary wind; per-cell labels are forest-raupach / nonforest-class / water-charnock; calm
   water yields explicit z0=0 (the 1e-6 clamp is gone) and only that state may carry z0=0.
6. Provenance is bound, not prose: the provider merges structured NBM/MODIS/LF2022 metadata,
   consumed source-cell identities, and mapping data into the solved-series provenance; the store
   refuses to build a wind manifest without them and binds them into RunManifest.windField.
   CompleteProfile/RunManifest wind input identity must equal the provider identity
   (`noaa-nbm-direct-10m-wind+wfield-1`); the legacy captured-environment placeholder is rejected.
7. `watch()` restores the prior runnable generation for failed wind-seam replacements — both a
   failed new selection and a failed clear (`terrainWind: null`) of a terrain-wind prior — while
   ordinary replacement failures keep the landed T8 superseded-until-explicit-recovery contract.
   `makeSpec` now treats an explicit `terrainWind: null` patch as a clear instead of silently
   resurrecting the base selection.

Enabling fixes forced by the items themselves (surfaced by the new tests):
- canonical role keys may contain interior capitals so the `windField` role can round-trip at all;
- the solved-series artifact is prepended (canonical `raw/windField/01-solved-series.bin` slot);
- the provider's per-frame finite check was quadratic (verticalMps scanned per cell) and is now linear.

Tradeoff: solved wind remains a raw audit artifact rather than a second normalized replay path;
identity and replay exactness are enforced through hashes and the manifest id.
