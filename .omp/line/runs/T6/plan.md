# T6 rework plan

1. Inspect the existing T6 branch diff, review records, and current spotting implementation, source provenance, status/legend UI, and focused tests.
2. Trace the FBFM40-to-Albini selection through code and expose a single explicit approximation/non-operational disclosure at every code-facing and user-facing provenance surface, without changing spotting behavior.
3. Update focused engine/UI tests to verify the disclosure while preserving the existing EVT group-level and RandomFront research-only disclosures.
4. Run the narrow T6-relevant tests plus a production build, record the decision and handoff, then commit all work.
