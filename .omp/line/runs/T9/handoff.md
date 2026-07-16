# T9 handoff
- Published `RunManifest`s are canonical, deep-frozen, and extend T8’s input/artifact fields; do not create a parallel manifest.
- `LayerProvider.prepared()` must exist after successful fill and own defensive raw response bytes plus complete provenance.
- Add future provider roles to `store.ts`’s `prepared` registry; generic code hashes raw artifacts and creates manifest/ZIP relationships.
- The six normalized paths are fixed: `normalized/{elevation,fuel,moisture1h,moisture10h,moisture100h,evt}.bin`.
- ZIP import validates central/local layout before bodies and accepts only Store compression, canonical order/JSON, exact entries, and bounded sizes.
- Imported replay must continue through `profileProviders` and T8 private publication; never call a live provider during import.
- Imported manifests describe original capture policy; `inputProfile === imported-replay` and the UI label describe current historical use.
- Old T8 complete profiles without `providerResults` remain locally parseable but cannot produce a portable raw-audit export.
- Exact archive errors are user-visible and invalid imports leave the published generation/manifest untouched.
