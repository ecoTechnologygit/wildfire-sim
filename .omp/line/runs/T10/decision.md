# T10 decision record

## Initiation-only physics
The engine applies the card’s Van Wagner (1977) primary threshold exactly as `Icrit_kW/m = (0.010 × CBH_m)^1.5`. The Rothermel Byram seam remains typed in MW/m and crosses an explicit `× 1,000` unit boundary before comparison. Equality is classified as crown-initiated. Zero/non-finite intensity, non-positive/non-finite CBH, and unavailable canopy data are rejected with distinct typed reason codes. This is diagnostic output only: it is never read by proposal probability, ember transport, burn timers, state transitions, or fuel consumption.

## Frozen-frontier determinism and storage
Crown evaluation uses the already frozen, numeric-sorted tick-start frontier after ordinary local proposals have consumed their established environment/RNG sequence. One allocation-free scalar Rothermel/Byram computation is retained per source and reused by spotting, preserving ember values while avoiding a second result object. Each evaluated source updates preallocated typed classification/reason/source/tick rasters and a preallocated 4,096-slot structure-of-arrays event ring. Ring insertion overwrites the oldest slot modulo capacity; object allocation occurs only when the UI explicitly asks for decoded entries.

## Provider and failure policy
The provider uses only the official `LF2022_CBH_CONUS` ImageServer. It validates dataset identity, thematic signed-16-bit encoding, `-9999`, 30 m service and GeoTIFF resolution, content types, sample count/domain, and embedded georeferencing before staging. LANDFIRE’s documented “meters * 10” representation is converted once with `raw / 10`. Installation is atomic and requires valid CBH coverage for every burnable cell. Provider failure makes crown diagnosis unavailable after settling but does not disable ordinary surface simulation.

## Provenance and portable seam
Every diagnostic exposes `MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION`; no text implies matched stand vintages. The CBH provider implements the landed T9 `PreparedProviderResult` contract (main `e28eec5`), returns defensive 100%-coverage acquisition identity over the burnable-cell domain, and retains both raw metadata JSON and GeoTIFF responses. T9 owns the portable manifest/ZIP schema; T10 intentionally does not extend the stale T8 RunManifest or normalized six-array replay contract. The follow-on integration registers the successful crown capture in T9’s dynamic prepared-provider collector; unavailable crown state is omitted rather than fabricated.

## Rebase onto landed T9 (main `22de567`)
`line/T10` was rebased onto main after T9 landed. `providers.ts` conflicts resolved in favor of the landed canonical contract (adds `normalization`/`captureFreshness`, `ownPreparedProviderResult`, `takePrepared`/`releasePrepared`); T10 keeps only its `crown?: LayerProvider` ProviderSet extension. `store.ts` conflicts resolved by grafting T10’s crown status/provider/tick wiring onto T9’s rewritten generation lifecycle (imported-replay branch, `providers` on Generation, `publishState`, capture release).

## Crown collector adapter
`manifestFor` transfers a successful crown capture (`takePrepared` first, `prepared` fallback, never the test fixture) into the extensible prepared-role registry under dynamic role `crown`. Crown contributes only `raw/crown/01-service-metadata.bin` and `raw/crown/02-cbh-geotiff.bin` audit artifacts plus a `providers.crown` provenance entry with a `none` freshness assertion; it never appears in the fixed five `inputs` roles and adds no normalized artifact (the canonical set stays at seven). Unavailable crown is omitted entirely. To satisfy landed validation (`coverage covered==total, percent==100`; non-fuel `nodata.count == 0`), the provider declares its truthful coverage domain — every burnable cell, guaranteed by the fail-closed complete-coverage guard — with `nodata { count: 0, value: -9999 }` documenting the service sentinel. `releaseGenerationCaptures` also releases crown bytes, and the provider clears its capture on take/release/dispose exactly like the landed providers.

## Rendering and inspection
Crown-initiated burning sources receive a magenta diagnostic tint inside the existing opaque burning-state branch. Ember/both channel markers and burned-state precedence remain earlier/higher-priority outcomes, and the existing O(front) tick paint/dirty-band upload path is unchanged. A bounded panel shows the newest eight decoded events, provider/error status, equations/units/citation, capacity, scope warning, and mixed-vintage identity; legend and status bar repeat the non-spread qualifier.

## Alternatives rejected
- A crown ROS multiplier, crown cell state, canopy consumption, or secondary spread model: explicitly outside V1 and scientifically unsupported by initiation alone.
- Treating CBH failure as a surface-generation failure: contradicts the fail-closed diagnostic/ordinary-surface contract.
- Guessing or interpolating missing CBH: violates complete official coverage and provenance requirements.
- Adding CBH to T8’s captured six-array profile or inventing a parallel manifest field: would diverge from T9’s canonical portable contract.
- Evaluating in insertion order or during local neighbor traversal: would make audit order depend on ignition/source traversal.
