# T9 decision

T9 extends T8 rather than replacing it: `RunManifest` retains T8’s top-level `inputProfile`, selected profile, five input identities, and six normalized hashes, then adds schema identity, engine/model identity, full configuration, structured provider provenance, freshness policy, and detailed portable artifact entries.

Providers expose a post-fill `prepared()` snapshot. Production publication fails if mandatory prepared provenance is absent; a test-only adapter exists solely for legacy store fixtures. Results defensively copy raw bytes, and manifest creation awaits engine/spotting readiness before hashing provider and normalized artifacts.

Portable archives use a small deterministic ZIP Store implementation instead of adding a dependency. Fixed timestamps, canonical entry order, canonical JSON, and no compression make identical inputs byte-identical. Import parses and cross-checks the complete central/local layout before reading entry bodies, then verifies CRC, SHA-256, lengths, relationships, schema, coverage, configuration, and normalized geometry.

Imported manifests retain their original capture assertion; the store separately marks the new local generation `imported-replay`. Replay providers consume only verified normalized bytes through T8’s private lifecycle, so import never calls live providers and the prior published run is untouched until atomic success.

The detailed artifact collector is role-extensible: new providers register one `PreparedProviderResult` and automatically receive canonical raw paths/hashes/relationships. Only T8’s six normalized arrays are hard-coded; future state layers must explicitly add their own normalized replay contract rather than masquerade raw audit bytes as replay state.
