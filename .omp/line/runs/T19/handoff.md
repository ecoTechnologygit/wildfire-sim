# T19 handoff

- `docs/MODEL_CARD.md` is the single source of truth for methodology; keep
  new physics/heuristics/sources additions there, not in README.
- Four regions in `docs/MODEL_CARD.md` are machine-generated between
  `<!-- GENERATED:<NAME>:START/END -->` markers (§1.1 fuel catalog + tuning
  defaults, §3 sources, §8.2 engine identity) — never hand-edit inside them;
  run `npm run docs:tables` after touching `PUBLIC_SOURCES`, `FUEL_MODELS`,
  `DEFAULT_TUNING`/`REFERENCE_CELL_M`, or `ENGINE_IDENTITY`.
- `npm test` now fails if any of the 9 frozen strings (see
  `src/engine/__tests__/docs.test.ts`) or the generated tables drift from
  `docs/MODEL_CARD.md` — this is intentional and load-bearing, not flaky.
- `CITATION.cff` has **no `license:` field** — there is no `LICENSE*` file
  at the repo root. A human needs to pick a license and add both files;
  `docs.test.ts` enforces `CITATION.cff`'s `version:` tracks
  `ENGINE_IDENTITY.version` but does not (and cannot) invent a license.
- If T16's `open-meteo` consumer-string fix lands, `docs/MODEL_CARD.md`'s
  generated sources table will just need a `npm run docs:tables` re-run — no
  manual prose changes required (per the task card's stated inheritance).
- **Tooling gotcha for future builders sharing this repo layout**: if your
  worktree and main checkout have byte-identical copies of a file you're
  about to `edit`, the tag-based resolution can land the write on the wrong
  checkout. Prefer `write` with the full absolute worktree path for the
  first touch of any file, then verify with `grep`/an absolute path before
  trusting it.
