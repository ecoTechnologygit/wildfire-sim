# T13 — Detections mode: decisions

## Why this approach
Mirrors T12 Ensemble mode's dedicated-app-mode pattern exactly (per
conventions.md), so the same operator mental model, hotkey-suspension
contract, and generation-lifecycle invalidation apply. A new sibling
`DetectionSnapshot` document reuses `RunManifest`'s canonical-JSON + sha256
identity conventions (`runManifest.ts`) rather than inventing a new scheme —
same pattern T12's `EnsembleManifest` already established.

## Key tradeoffs / decisions

- **CSV parsing is order-independent on columns, order-dependent on the exact
  set.** The official FIRMS schema is fixed, but tolerating column reordering
  (verified against real per-region downloads sometimes varying) is strictly
  friendlier without weakening validation — an extra or missing column still
  hard-rejects the whole file.
- **Exclusion precedence for a row matching multiple filters: cutoff →
  confidence → bounds.** A row is assigned exactly one outcome; this fixed
  order is a modeling choice (documented in `firmsDetections.ts`) since the
  acceptance criteria test each filter independently, not their interaction.
- **Default-accepted candidates, explicit reject.** Filtered-in rows start
  accepted; the operator's action is rejecting unwanted ones. This matches
  "every candidate individually rejectable" and is the natural UX for
  reviewing a batch of already-relevant satellite detections.
- **No dedicated UI for snapshot export/import.** T12 established this
  precedent: `exportEnsembleManifest`/`importEnsembleManifest` are store-only
  actions with no EnsembleBar wiring, tested at the store/engine level. T13's
  `exportDetectionSnapshot`/`importDetectionSnapshot` follow the same
  precedent — behavior is fully implemented and tested (`storeDetections.test.ts`),
  UI wiring is a natural, low-risk follow-up but out of scope here for
  consistency with the established pattern, not an oversight.
- **Footprint ellipse is equirectangular, axis-aligned (scan=E-W, track=N-S).**
  FIRMS doesn't publish a per-pixel bearing; any reasonable display-only
  approximation is correct since it never touches ignition logic
  (mapping policy is CENTER CELL only, enforced in `filterFirmsRows`, which
  never reads scan/track for anything but the DetectionCandidate payload
  handed to the display layer).
- **Cutoff default = `Date.now()` on import**, matching FIRMS being a
  retrospective (already-detected) feed; the operator dials it back to
  exclude later detections rather than dialing it forward.
- **Confirm computes outcomes fresh from cached parsed rows + current
  filters/rejections** rather than trusting a possibly-stale candidate array
  in state — avoids any state-tearing between filter changes and confirm.
- **Unburnable exclusion happens only at confirm**, not at import/filter time,
  per the card's decided section — a candidate can be inspected and even
  accepted while unburnable; the exclusion and its count/markers only
  materialize when the operator commits.

## Alternatives rejected
- **WFIGS/NIFC live ArcGIS fetch**: explicitly out of scope (decided section);
  file-import is the only keyless path for FIRMS specifically since it has no
  CORS header.
- **Map-click-only accept/reject** (no list): list + map marker click are both
  wired (`toggleDetectionCandidate` from either), but a list-only fallback
  would have been simpler; kept both since the pitch explicitly calls out
  map inspection and a large CSV benefits from a scannable list.
