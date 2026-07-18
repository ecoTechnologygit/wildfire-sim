/**
 * Docs-consistency gate (T19): fails the moment docs/MODEL_CARD.md drifts
 * from the code it documents — either its generated tables (checked via the
 * same pure function `npm run docs:tables -- --check` uses) or a
 * hand-written mention of a frozen disclosure/citation/identity string.
 * Every expected string is imported from the module that owns it; nothing
 * here is retyped, so a code change to any of them fails this suite until
 * docs/MODEL_CARD.md and/or CITATION.cff are updated to match.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CROWN_INITIATION_DISCLOSURE, CROWN_MIXED_VINTAGE_PROVENANCE, VAN_WAGNER_1977_CITATION, VAN_WAGNER_CRITICAL_INTENSITY_EQUATION } from '../crown';
import { ENGINE_IDENTITY } from '../data/runManifest';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE, GROUP_ELIGIBILITY_DISCLOSURE, SPHERICAL_PROXY_DISCLOSURE } from '../spotting';
import { HISTORICAL_BENCHMARK_SCOPE } from '../validation/report';
import { checkModelCard } from '../../../scripts/docTables';

const REPO_ROOT = join(__dirname, '..', '..', '..');
const modelCard = readFileSync(join(REPO_ROOT, 'docs', 'MODEL_CARD.md'), 'utf8');
const citation = readFileSync(join(REPO_ROOT, 'CITATION.cff'), 'utf8');

describe('docs anti-drift', () => {
  it('every generated table in docs/MODEL_CARD.md matches the source-of-truth modules byte-exact', () => {
    const result = checkModelCard(modelCard);
    expect(result.ok, result.diffSummary).toBe(true);
  });

  it('docs/MODEL_CARD.md quotes every frozen disclosure and citation verbatim', () => {
    for (const frozen of [
      SPHERICAL_PROXY_DISCLOSURE,
      GROUP_ELIGIBILITY_DISCLOSURE,
      FBFM40_ALBINI_APPROXIMATION_DISCLOSURE,
      CROWN_INITIATION_DISCLOSURE,
      CROWN_MIXED_VINTAGE_PROVENANCE,
      VAN_WAGNER_1977_CITATION,
      VAN_WAGNER_CRITICAL_INTENSITY_EQUATION,
      ENGINE_IDENTITY.modelVersion,
      HISTORICAL_BENCHMARK_SCOPE,
    ]) {
      expect(modelCard, `missing verbatim: ${frozen}`).toContain(frozen);
    }
  });

  it('CITATION.cff version tracks ENGINE_IDENTITY.version', () => {
    const match = /^version:\s*"?([^"\n]+)"?\s*$/m.exec(citation);
    expect(match, 'CITATION.cff must declare a top-level version: field').not.toBeNull();
    expect(match![1]).toBe(ENGINE_IDENTITY.version);
  });
});
