Wind series identity: encodeWindSeries/decodeWindSeries/windFrameHash in runBundle.ts are the single canonical hash/serialization seam; payloads carry horizonStartMs/horizonEndMs + 25 frame hashes.
Production wind selection = TerrainWindSelection{series, capture, mesh, solveOptions?}; capture holds raw validator inputs and fill() re-validates NBM/MODIS/LF2022 fail-closed before solving.
mapNbmFrameToBoundary needs {bbox, haloCells}; it is geographic (cell-centre registration), never index-scaled.
forestRaupachRoughness is Floors WES Eq.5–8/Raupach 1994; constants exported as RAUPACH_*; λ=LAI/2.
WindSurfaceProperties has per-cell `sources` labels; z0=0 is legal only for zero-wind water-charnock cells; surfaces are per frame via buildWindFieldSeries extras/worker options.
Solved-series provenance carries sourceMetadata/sourceCellIdentities/mapping; store manifestFor fails closed without them and prepends the solved-series artifact at raw/windField/01-solved-series.bin.
Wind input identity everywhere is WIND_FIELD_PROVIDER_ID ('noaa-nbm-direct-10m-wind+wfield-1'); 'captured-environment' placeholders are rejected.
watch() restores the prior runnable generation only for failed wind-seam replacements (selection or clear); plain replacement failures keep T8 superseded semantics; explicit terrainWind:null patches clear.
Canonical manifest role keys allow interior capitals (windField); parseProvider leading char stays lowercase.
Focused matrix: 14 files / 68 tests green; npm run build green.
