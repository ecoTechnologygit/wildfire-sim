# T7 decision

## Decision

Implemented the evidence-independent replay-validation core as pure modules and made fixture preparation fail closed. The headless runner instantiates the ordinary `SimulationEngine` with replay-mode pinned providers; it does not reproduce or replace any propagation behavior.

## Why

The public EGP data page states that its catalog requires an NIFC AGOL login and says only that datasets are “primarily public domain.” It does not provide two public, stable, licensed, downloadable Northern California Douglas-fir progression records. The task explicitly forbids inventing a fixture, using mutable/network truth, or substituting final perimeter geometry. Therefore the only correct state without a reviewed source handoff is a deterministic offline harness whose `npm run validate` report fails fixture preparation rather than producing a misleading score.

## Tradeoffs and rejected alternatives

- Rejected Carr/Dixie/Caldor web-map material: the located public records lacked the required EGP provenance, explicit redistributable progression-data license, or both.
- Rejected synthetic or final-perimeter fixtures: they would erase interval-arrival truth and violate the card.
- Used cell-centre rasterization and cardinal burned/non-burned boundary cells: both are deterministic, explicit, and shared by prediction and observation.
- Kept held-out scores and ratchet inputs separate from training reports so calibration cannot silently move the gate.
