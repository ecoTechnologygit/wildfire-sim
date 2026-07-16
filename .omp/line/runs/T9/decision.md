# T9 decision

T9 extends T8’s atomic private-generation lifecycle with one canonical, deep-frozen `RunManifest`; it does not create a parallel replay path. The manifest records exact configuration (including `minutesPerTick`), provider identities/times/coverage/nodata/normalization, capture-time freshness assertions, and canonical artifact relationships.

Live weather is a seventh normalized artifact. Its canonical JSON contains the full validated lattice, hourly timeline, and every weather array, so import reconstructs the same `OpenMeteoEnvironmentField` and preserves spatial/temporal sampling rather than a center-cell display sample.

Portable archives use deterministic ZIP Store with fixed timestamps, canonical order/JSON, CRC, SHA-256, exact required paths, bounded resources, and strict central/local-header checks. Import validates relationships, configuration/grid domains, coverage/nodata semantics, normalized value domains, and weather equivalence before a private engine can publish.

Freshness is evaluated at original capture time, not import time. Each time-sensitive provider assertion names a provider-valid instant and inclusive maximum age; request ≤ retrieval ≤ capture is mandatory. Verified replay may be arbitrarily old now without weakening the original assertion.

Raw bytes have one post-publication backing owner. Providers copy network/storage bytes at their trust boundary, return defensive inspection copies, transfer the owned backing with `takePrepared`, and release captures on failure/supersession. Manifest artifact maps and retained provenance intentionally alias that one backing; import defensively copies archive input and each accepted entry once.

The prepared-result collector remains role-extensible: a new provider registers one `PreparedProviderResult`; generic code derives canonical raw paths, hashes, URLs, and relationships. Normalized replay artifacts remain explicit contracts rather than treating audit bytes as replay state.
