# T19 decisions

## Anti-drift architecture: pure-function generator, not a CLI-only script

`scripts/docTables.ts` exports pure functions (`buildGeneratedRegions`,
`regenerateModelCard`, `checkModelCard`) with no I/O. `scripts/genDocTables.ts`
is a thin CLI wrapper (reads/writes `docs/MODEL_CARD.md`, argv parsing,
process.exit). This lets `src/engine/__tests__/docs.test.ts` import and call
`checkModelCard` directly under Vitest's native TS transform — no child-process
spawn, no dependency on `scripts/run.mjs`'s esbuild bundling inside the test
suite (that bundling remains exactly the T7-established pattern for the CLI
entry point itself, per the card's constraint). Rejected alternative: making
the test suite `execFileSync` the CLI — slower, harder to get a clean
assertion message from, and duplicates the check logic.

## Four generated tables, three doc locations, one canonical region each

`PUBLIC_SOURCES` generates once (§3 "Implemented vs. planned"); §5 ("Data
sources: license/coverage/freshness/fallback") references §3 by pointer
instead of re-embedding the same marker pair, because the marker-replacement
algorithm processes each declared marker name exactly once — a second
occurrence would silently never regenerate. `FUEL_MODELS` lives in §1.1
(next to the equations it's benchmark metadata for). `TUNING_DEFAULTS`
(spreadScale/maxSpreadProb/REFERENCE_CELL_M) was originally drafted under
§7 (benchmark) by mistake — moved to §1.1 beside the CA probability formula
it actually parameterizes, since §7's ratchet numbers are a *different*,
hand-written table (benchmark scores, not engine tuning). `ENGINE_IDENTITY`
lives in §8.2, next to the strict manifest-parse-gate explanation it backs.

## `HISTORICAL_BENCHMARK_SCOPE`: extracted, not retyped, pure refactor

The task card requires the T7 benchmark scope string be "imported from the
modules, never retyped in the test." `validation/report.ts` only had the
string as an inline literal (both in the `HistoricalValidationReport.scope`
type and in the returned object). Extracted a `BENCHMARK_SCOPE` local const
+ exported `HISTORICAL_BENCHMARK_SCOPE` alias, used for both the type
(`typeof BENCHMARK_SCOPE`) and the value — zero behavioral change (same
literal, same type), confirmed via `npm run validate` producing an identical
report shape and the full existing `historicalReplay.test.ts` /
`historicalFixtures.test.ts` suites staying green untouched.

## CITATION.cff: no license field, escalated rather than invented

No `LICENSE*` file exists at the repo root (verified via glob before and
after this task). Per the card's explicit non-goal ("no license file
invention — absence escalated to human"), `CITATION.cff` omits the
`license:` key entirely with an explanatory comment, rather than guessing
MIT/Apache/etc. **This needs a human decision** — see handoff.md.

## Author placeholder: derived from `git remote`, not invented

`authors` uses `name: "ecoTechnologygit"` (the actual GitHub org owning this
repo, read from `git remote -v`), with a comment flagging it as a
placeholder for the repo owner to replace with real name(s)/ORCID — per the
card's "authors placeholder per repo owner" instruction, grounded in the
actual repo identity rather than a generic "TODO".

## Model-card link placement: inside the `runManifest &&` provenance block

The task says "beside the existing provenance disclosure." The only
always-rendered provenance-labeled element (`aria-label="Current run
provenance"`, `CURRENT PROVENANCE` ctl-row) only renders when a run manifest
exists, so the link was placed immediately after it inside the same
conditional fragment — it appears exactly when the disclosure it augments
appears, never orphaned in an unrelated always-visible section.

## Tooling incident: `edit`-tool cross-worktree tag collision on `package.json` and `report.ts`

Early in the task, `edit` calls against this worktree's `package.json` and
`src/engine/validation/report.ts` reported success but the change landed in
the **main checkout** (`/private/tmp/wildfire-sim/`) instead — both files
were byte-identical (and thus tag-identical) between main and this worktree
at that point, and the edit tool's filename+tag fallback apparently matched
the wrong physical file. Diagnosed via `md5`/`grep` against explicit
absolute paths on both checkouts. Fixed by: (1) always using `write` with
the full absolute worktree path for every subsequent change (verified by
`write`'s returned hash, then independently re-verified with `grep`/`md5`
against the literal worktree path) instead of relying on `edit`'s
`[PATH#TAG]` resolution once two checkouts could plausibly collide;
(2) notifying `Main`, who confirmed and reverted the two stray main-checkout
changes; this worktree's copies were never affected by that revert since
they were separately, correctly written. No main-checkout file was touched
by me after this was diagnosed.
