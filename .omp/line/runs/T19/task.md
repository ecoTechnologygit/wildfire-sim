# T19 — Publish a citable model card and reproducibility guide

status: queued · rework: 0 · created: 2026-07-18T17:29:24.752Z

## Spec

## Pitch

A reference simulator needs public documentation separating implemented physics from heuristics and planned sources. Today those facts live in code comments, frozen disclosure constants, and UI notes; there is NO README, docs/, or CITATION file whatsoever. Publish a README + model card + citation file whose load-bearing claims are mechanically checked against the code's canonical metadata so they cannot drift.

## Goal

Three documents: README.md (what emberline is, quickstart, links — thin and stable), docs/MODEL_CARD.md (methodology: equations + units, bibliography, implemented-vs-planned ladder, labeled heuristics, determinism boundaries, source licenses/coverage/freshness/fallback semantics, benchmark honesty, and a "Reproducing a run" section covering bundle export→import replay and the `npm run validate` walkthrough), and CITATION.cff. Anti-drift is hybrid: a generator script maintains the data tables (sources catalog from PUBLIC_SOURCES, fuel catalog, tuning defaults, engine identity) between markers with a --check mode, and a vitest docs suite runs the check AND asserts hand-written prose contains the frozen canonical strings verbatim. SimulationPanel's provenance area gains a static link to the model card. No behavioral code changes.

## Decided

- Artifact set: README.md + docs/MODEL_CARD.md + CITATION.cff; reproducibility is a MODEL_CARD section, not a fourth document (two methodology-adjacent docs would drift against each other).
- Anti-drift (hybrid): scripts doc-table generator writes marked regions of MODEL_CARD.md from code (PUBLIC_SOURCES, FUEL_MODELS catalog, DEFAULT_TUNING + REFERENCE_CELL_M, ENGINE_IDENTITY); `--check` mode diffs regenerated output byte-exact. A vitest docs-consistency suite runs the check and asserts verbatim presence of: SPHERICAL_PROXY_DISCLOSURE, GROUP_ELIGIBILITY_DISCLOSURE, FBFM40_ALBINI_APPROXIMATION_DISCLOSURE, CROWN_INITIATION_DISCLOSURE, CROWN_MIXED_VINTAGE_PROVENANCE, VAN_WAGNER_1977_CITATION, VAN_WAGNER_CRITICAL_INTENSITY_EQUATION, ENGINE_IDENTITY.modelVersion, and the T7 benchmark scope string — imported from the modules, never retyped in the test.
- In-app link: one static anchor (repo URL/#anchor) beside the existing provenance disclosure in SimulationPanel. No bundled markdown renderer.
- Content honesty rules: heuristics labeled as such (risk chip, residence-time calibration, CA geometry factor); research-only/diagnostic-only framings use the frozen strings' exact language; benchmark section mirrors T7's committed scope ("narrow Northern California Douglas-fir…, not a general-CONUS accuracy claim") and current RATCHET.md scores, framed as a regression gate; determinism section documents seed-stream separation, canonical-JSON identity, and the ±10% cross-platform float tolerance rationale from T7.

## Acceptance criteria

- README.md: project identity, quickstart (dev/build/test/validate), pointers to MODEL_CARD, CITATION, and the validation harness; no methodology claims of its own (single source of truth stays in the model card).
- MODEL_CARD.md sections: (1) implemented physics with equations + units — Rothermel 1972 surface spread on Scott & Burgan FBFM40 fuel beds, Byram intensity, Van Wagner crown initiation (diagnostic-only), Albini spotting transport (research-only + approximation disclosure), Nelson/NFDRS4 dead-fuel moisture pipeline, 3-D mass-consistent terrain wind solve; (2) full bibliographic references; (3) implemented vs planned ladder (driven by PUBLIC_SOURCES status + board pointers); (4) heuristics and known limits (risk chip, residence calibration, CA geometry, calibration state); (5) data sources: license, coverage, freshness, fallback semantics (live → captured profile → imported bundle, per store fallbackDecision values); (6) determinism boundaries; (7) benchmark: GeoMAC fixtures, metrics, current held-out scores, ratchet semantics; (8) Reproducing a run: export bundle → import replay → `npm run validate`, with expected outputs.
- CITATION.cff: valid CFF 1.2 (title, version matching ENGINE_IDENTITY.version, authors placeholder per repo owner, license field consistent with the repo's license file if present — absent license file is surfaced to the human, not invented).
- Generator: `npm run docs:tables -- --check` (or equivalent) exits non-zero when any marked table differs from regenerated content; regeneration is deterministic (stable ordering).
- Docs-consistency suite: fails when any imported canonical string is missing from the model card verbatim; fails when the generator check fails; runs in `npm test`.
- Drift demonstration: changing ENGINE_IDENTITY.modelVersion (or any disclosure) without touching docs fails the suite — shown once in the task's test evidence.
- SimulationPanel: provenance area renders the model-card link; SimulationPanel.test.ts asserts its presence/target.
- No engine/UI behavior changes beyond the link; all existing tests green.

## Constraints (grounded in code)

- Frozen canonical anchors: spotting.ts:13-21, crown.ts:8-11, runManifest.ts:7-11 (ENGINE_IDENTITY; modelVersion is a strict manifest-parse gate at 311-312 — the doc references it via the constant, never a retyped literal), sources.ts PUBLIC_SOURCES, types.ts DEFAULT_TUNING/REFERENCE_CELL_M/FUEL_MODELS, risk.ts:3-8 heuristic framing.
- T7 artifacts: benchmark scope string + RATCHET.md scores + license evidence under src/engine/__fixtures__/historical/evidence/ (GeoMAC FGDC, US-gov public domain); Open-Meteo attribution is CC-BY-4.0 (recorded in fixture weather.json).
- I16 (ready) corrects the sources.ts open-meteo consumer string — the generated sources table consumes the catalog so it inherits that fix automatically; no coordination needed beyond regeneration.
- The card documents the Rothermel path — NOT the removed factor system (P13's factors/{wind,slope}.ts evidence is stale; T5 removed factorized spread). The SpreadFactor extension seam may be mentioned as an extension point only.
- Table generation must import from src modules (Node-side via the existing scripts/run.mjs esbuild runner pattern from T7) — no duplicated data.
- Board cross-references (I12/I13/I15 planned features) belong in the ladder as "planned", phrased without promising delivery.

## Blast radius (predicted)

- NEW: README.md, docs/MODEL_CARD.md, CITATION.cff
- NEW: scripts doc-table generator (reusing scripts/run.mjs runner) + docs-consistency vitest suite (src/engine/__tests__/docs.test.ts or similar)
- src/ui/panels/SimulationPanel.tsx + src/ui/__tests__/SimulationPanel.test.ts — provenance link
- package.json — docs:tables script
- Non-goals: no in-app markdown rendering; no behavior changes; no new claims beyond code-backed facts; no license file invention (absence escalated to human)

## Evidence

- Absent today: README*, docs/**, CITATION* (verified glob 2026-07-17)
- src/engine/spotting.ts:13-21; src/engine/crown.ts:8-11 — frozen disclosures/citations/equations
- src/engine/data/runManifest.ts:7-11,311-312 — ENGINE_IDENTITY + strict version gate
- src/engine/data/sources.ts — PUBLIC_SOURCES (wired/planned + license text)
- src/engine/types.ts — FUEL_MODELS catalog, DEFAULT_TUNING, REFERENCE_CELL_M
- src/engine/risk.ts:3-8 — heuristic risk framing
- src/engine/__fixtures__/historical/ — RATCHET.md, scope string, license evidence (T7)
- src/ui/panels/SimulationPanel.tsx + __tests__/SimulationPanel.test.ts:111-120 — provenance surface
- scripts/run.mjs — established Node/TS script runner (T7)
- Stale in P13: src/engine/factors/{wind,slope}.ts do not exist (T5)

_Promoted from improvement P13 (docs, effort M)._

_Promoted from idea I19._

## Blast radius (predicted)

- README.md
- docs/MODEL_CARD.md
- CITATION.cff
- scripts/
- src/engine/__tests__/
- src/ui/panels/SimulationPanel.tsx
- src/ui/__tests__/SimulationPanel.test.ts
- package.json
