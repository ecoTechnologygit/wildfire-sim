# Held-out accuracy ratchet — baseline record

`ratchet.json` is the committed held-out baseline enforced by `npm run validate`.
Every bound is independent; there is no composite score and no compensation
between metrics. Training (Hirz) output never feeds this file.

## Initial baseline (seeded 2026-07-16)

Seeded once through the documented explicit path:

```
node scripts/run.mjs scripts/seedHeldOutBaseline.ts
```

- Held-out fixture: Delta Fire `2018-CASHF-001444`, manifest sha256
  `99383acdc6fae908777cd55c0c72ee277a069cd04c62756d811842d517e22d91`
  (pins every input and observed-progression hash inside it).
- Measured held-out scores at seeding (ordinary `SimulationEngine`, seed 20180905):
  - IoU per timestamp: `2018-09-05T22:01Z` 0.0004653327, `2018-09-06T03:00Z`
    0.0045850527, `2018-09-07T05:35Z` 0.0287738577; macro 0.0112747477.
  - Symmetric mean boundary distance (m): 3302.29, 3231.46, 3490.91; macro 3341.55.
  - Arrival: mean interval exceedance 413.70 min; within-interval fraction
    0.0102739726 over 2628 observable cells.
- Tolerance policy: floors = measured × 0.9 (rounded to 1e-6), ceilings =
  measured × 1.1 (rounded to 0.01). Purely a cross-platform floating-point
  guard on an otherwise deterministic replay; every bound remains violable.

These scores are an honest v1 statement of model skill on this narrow
Northern-California Douglas-fir benchmark — the ratchet prevents silent
regression; it is not an accuracy claim.

## Changing the baseline

1. The seeding script refuses to overwrite an existing `ratchet.json`.
2. Updates must go through `proposeTightenedHeldOutRatchet`
   (`src/engine/validation/ratchet.ts`), which rejects any loosened bound and
   any fixture-hash change, and records old/new baselines plus old/new
   held-out scores for review.
3. Bounds only ever tighten. Fixture changes require a new reviewed baseline
   seeded from the new manifest hash, with this document updated alongside.
