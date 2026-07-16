# T7 fixture-option research plan

## Approach

1. Re-check the prior fail-closed handoff and the exact fixture acceptance criteria.
2. Inspect authoritative Wildland Fire EGP and linked official catalog records for concrete incident/progression candidates, favoring stable ArcGIS item/service identifiers over web-map claims.
3. For every candidate, record direct item/service URLs, incident identifier, license text/URL, temporal/progression evidence, Northern California Douglas-fir evidence, and whether immutable redistributable artifacts could be committed.
4. Pin fixtures only if all evidence is public, explicit, and satisfies the card. Otherwise leave the existing validation implementation and fixture claims unchanged.
5. Update the handoff with a concise evidence-first option matrix and commit the research artifacts.

## Files to touch

- `.omp/line/runs/T7/{plan,decision,handoff}.md`

## Verification plan

- Check each cited URL directly and retain only facts visible in the authoritative source.
- Confirm the worktree is clean after committing the research documentation.
