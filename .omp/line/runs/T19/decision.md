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


## Rework #1 (review defect 1): §1.1 SpreadFactor seam + CA formula corrected

The card previously claimed the `SpreadFactor` extension seam provides
"wind/slope/fuel/moisture influence multipliers on top of the Rothermel
rate" — this directly contradicted `src/engine/factors.ts`'s own docstring
("Fuel, dead-fuel moisture, wind, and slope are not factors: the engine
combines them only through Rothermel"). Re-read `factors.ts` in full
(including the `roadFirebreakFactor` doc example) and `engine.ts:439-448`
directly before rewriting — did not guess. Fixed `docs/MODEL_CARD.md` §1.1:

1. The seam sentence now states the extension point is for **non-physical
   probability gates** (road firebreaks, suppression lines, per the
   `roadFirebreakFactor` example in `factors.ts`'s own registration guide)
   layered on top of the already-computed Rothermel ignition probability —
   never an alternate spread-rate source, and explicitly never wind/slope/
   fuel/moisture (those are Rothermel-only, per `factors.ts`'s own
   docstring).
2. The printed CA probability formula now includes the
   `F = registry.combined(ctx, from, to, dir)` term that `engine.ts:448`
   actually multiplies in (previously silently dropped), and states that
   production has zero registered factors today (`factors: []`,
   `src/state/store.ts:329` — verified directly), so `F ≡ 1` and the
   printed rate reduces to Rothermel-only until a factor is registered.

Verified: `npx vitest run src/engine/__tests__/docs.test.ts` stays green
(3/3) after the prose-only edit (the `checkModelCard` byte-exact table
check and the frozen-string verbatim check only cover the four
`GENERATED:*` marker regions and the 9 frozen disclosure/citation strings —
neither of which this edit touched).

## Rework #1 (review defect 2): drift demonstration actually executed and captured

The original pass only *stated the intent* to demonstrate drift in
plan.md; it was never actually run or captured anywhere auditable. Executed
now, in this worktree, exactly as follows:

**1. Baseline checksum** (`src/engine/data/runManifest.ts`, which owns
`ENGINE_IDENTITY`):

```
$ md5 -q src/engine/data/runManifest.ts
3f8bb398fe9d88ed525c59ff20919810
```

**2. Mutation.** Changed line 10 from

```
  modelVersion: 'rothermel-1972+albini-spotting-research-v1',
```

to

```
  modelVersion: 'rothermel-1972+albini-spotting-research-v2-DRIFT-TEST',
```

with no other change to the file (git-diff-confirmed single-line change at
mutation time).

**3. Ran `npx vitest run src/engine/__tests__/docs.test.ts` against the
mutated file — captured actual failing output:**

```
 ❯ src/engine/__tests__/docs.test.ts (3 tests | 2 failed) 5ms
   × docs anti-drift > every generated table in docs/MODEL_CARD.md matches the source-of-truth modules byte-exact 3ms
     → line 550:
  - actual:   | modelVersion | rothermel-1972+albini-spotting-research-v1 | physics/heuristics identifier bound into every run manifest |
  - expected: | modelVersion | rothermel-1972+albini-spotting-research-v2-DRIFT-TEST | physics/heuristics identifier bound into every run manifest |: expected false to be true // Object.is equality
   × docs anti-drift > docs/MODEL_CARD.md quotes every frozen disclosure and citation verbatim 1ms
     → missing verbatim: rothermel-1972+albini-spotting-research-v2-DRIFT-TEST: expected '# emberline model card\n\nThis is the…' to contain 'rothermel-1972+albini-spotting-resear…'
   ✓ docs anti-drift > CITATION.cff version tracks ENGINE_IDENTITY.version 0ms

 FAIL  src/engine/__tests__/docs.test.ts > docs anti-drift > every generated table in docs/MODEL_CARD.md matches the source-of-truth modules byte-exact
AssertionError: line 550:
  - actual:   | modelVersion | rothermel-1972+albini-spotting-research-v1 | physics/heuristics identifier bound into every run manifest |
  - expected: | modelVersion | rothermel-1972+albini-spotting-research-v2-DRIFT-TEST | physics/heuristics identifier bound into every run manifest |: expected false to be true // Object.is equality

 FAIL  src/engine/__tests__/docs.test.ts > docs anti-drift > docs/MODEL_CARD.md quotes every frozen disclosure and citation verbatim
AssertionError: missing verbatim: rothermel-1972+albini-spotting-research-v2-DRIFT-TEST: expected '# emberline model card\n\nThis is the…' to contain 'rothermel-1972+albini-spotting-resear…'

Test Files  1 failed (1)
     Tests  2 failed | 1 passed (3)
```

Both the generator's byte-exact `ENGINE_IDENTITY` table check
(`checkModelCard`) and the frozen-verbatim-string check fail independently
on the mutated `modelVersion`, exactly as the acceptance criterion
requires; the unrelated `CITATION.cff` version-tracking test correctly
stayed green (it checks `version`, not `modelVersion`).

**4. Reverted the mutation exactly** (`write` restored the pre-mutation
file content captured in step 1, byte-for-byte):

```
$ md5 -q src/engine/data/runManifest.ts
3f8bb398fe9d88ed525c59ff20919810   # matches baseline exactly
$ git diff src/engine/data/runManifest.ts
                                     # (empty — zero diff)
$ git status --porcelain
                                     # (empty)
```

**5. Re-ran the suite green after revert:**

```
 ✓ src/engine/__tests__/docs.test.ts (3 tests) 2ms
 Test Files  1 passed (1)
      Tests  3 passed (3)
```

This closes the acceptance criterion: "changing `ENGINE_IDENTITY.modelVersion`
(or any disclosure) without touching docs fails the suite" is now
demonstrated, captured, and auditable from this file — not just claimed.
