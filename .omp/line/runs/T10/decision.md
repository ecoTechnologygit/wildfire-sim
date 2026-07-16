# T10 decision record

## Initiation-only physics
The engine applies the card’s Van Wagner (1977) primary threshold exactly as `Icrit_kW/m = (0.010 × CBH_m)^1.5`. The Rothermel Byram seam remains typed in MW/m and crosses an explicit `× 1,000` unit boundary before comparison. Equality is classified as crown-initiated. Zero/non-finite intensity, non-positive/non-finite CBH, and unavailable canopy data are rejected with distinct typed reason codes. This is diagnostic output only: it is never read by proposal probability, ember transport, burn timers, state transitions, or fuel consumption.

## Frozen-frontier determinism and storage
Crown evaluation uses the already frozen, numeric-sorted tick-start frontier after ordinary local proposals have consumed their established environment/RNG sequence. One allocation-free scalar Rothermel/Byram computation is retained per source and reused by spotting, preserving ember values while avoiding a second result object. Each evaluated source updates preallocated typed classification/reason/source/tick rasters and a preallocated 4,096-slot structure-of-arrays event ring. Ring insertion overwrites the oldest slot modulo capacity; object allocation occurs only when the UI explicitly asks for decoded entries.

## Provider and failure policy
The provider uses only the official `LF2022_CBH_CONUS` ImageServer. It validates dataset identity, thematic signed-16-bit encoding, `-9999`, 30 m service and GeoTIFF resolution, content types, sample count/domain, and embedded georeferencing before staging. LANDFIRE’s documented “meters * 10” representation is converted once with `raw / 10`. Installation is atomic and requires valid CBH coverage for every burnable cell. Provider failure makes crown diagnosis unavailable after settling but does not disable ordinary surface simulation.

## Provenance and portable seam
Every diagnostic exposes `MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION`; no text implies matched stand vintages. The CBH provider adopts T9 commit `0cb578f`’s `PreparedProviderResult` contract verbatim, returns defensive 100%-coverage acquisition identity, and retains both raw metadata JSON and GeoTIFF responses. T9 owns the portable manifest/ZIP schema; T10 intentionally does not extend the stale T8 RunManifest or normalized six-array replay contract. The only follow-on integration is registration of a successful `generation.providers.crown.prepared()` result in T9’s dynamic prepared-provider collector; unavailable crown state is omitted rather than fabricated.

## Rendering and inspection
Crown-initiated burning sources receive a magenta diagnostic tint inside the existing opaque burning-state branch. Ember/both channel markers and burned-state precedence remain earlier/higher-priority outcomes, and the existing O(front) tick paint/dirty-band upload path is unchanged. A bounded panel shows the newest eight decoded events, provider/error status, equations/units/citation, capacity, scope warning, and mixed-vintage identity; legend and status bar repeat the non-spread qualifier.

## Alternatives rejected
- A crown ROS multiplier, crown cell state, canopy consumption, or secondary spread model: explicitly outside V1 and scientifically unsupported by initiation alone.
- Treating CBH failure as a surface-generation failure: contradicts the fail-closed diagnostic/ordinary-surface contract.
- Guessing or interpolating missing CBH: violates complete official coverage and provenance requirements.
- Adding CBH to T8’s captured six-array profile or inventing a parallel manifest field: would diverge from T9’s canonical portable contract.
- Evaluating in insertion order or during local neighbor traversal: would make audit order depend on ignition/source traversal.
