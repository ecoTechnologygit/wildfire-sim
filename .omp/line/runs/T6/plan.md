# T6 final gate-repair plan

1. Reproduce the ordered full-suite interaction around `storeReadiness.test.ts` and inspect the generation/provider lifecycle, deferred test controls, and T6 EVT wiring.
2. Repair the production lifecycle at the source so replacement generations own and settle their pending provider work while stale callbacks remain inert.
3. Add or adjust a focused regression test for the discovered cross-test interaction; run the ordered reproduction and T6-focused tests.
4. Record the decision and handoff, commit the repair, and verify the worktree is clean.

Expected touch points: `src/state/store.ts`, provider/lifecycle code or focused state tests, and this run directory.
