# T9 handoff
- Published manifests are canonical/deep-frozen and extend T8; do not introduce another manifest or replay path.
- Production providers copy at acquisition, expose defensive `prepared()`, transfer with `takePrepared()`, and clear with `releasePrepared()`.
- `normalized/weather.json` owns the full lattice/timeline/arrays and must remain observationally equivalent after import.
- Add provider roles to the prepared registry; generic code derives raw paths, hashes, URLs, freshness, and relationships.
- ZIP import is Store-only, canonical-order, central-directory-first, bounded, CRC/SHA verified, and network isolated.
- Freshness is proven at original capture with inclusive age limits; current age is exempt only after verified import.
- Imported replay must use `profileProviders` and T8 private publication; failure retains the prior generation.
- Artifact/provenance views intentionally alias one owned raw backing; trust-boundary/public snapshots must copy.
- Invalid archive errors remain exact and user-visible; display-only controls must not replace manifest/engine identity.
