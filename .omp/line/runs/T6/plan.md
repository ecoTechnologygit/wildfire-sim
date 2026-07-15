# T6 landing rebase plan

1. Rebase `line/T6` onto the current `main`, inspect every conflict in the state and spotting UI paths, and preserve the semantics from both parents rather than choosing a side mechanically.
2. Resolve `store.ts`, `StatusBar.tsx`, and `SimulationPanel.tsx` by retaining main's live-moisture behavior together with T6's spotting state, controls, provenance, and explicit research/approximation disclosures.
3. Run focused state/UI tests covering the merged paths plus `npm run build`; record the exact resolution and evidence in the T6 decision and handoff artifacts.
4. Commit the completed rebase with its updated run artifacts and confirm the worktree is clean.
