/**
 * T15 — candidate parameter manifest: the byte-reproducible artifact
 * `npm run calibrate` emits. Deliberately carries NO wall-clock timestamp —
 * determinism (two runs from identical inputs emit byte-identical output) is
 * an acceptance criterion, and a capture time would break it for no benefit
 * (unlike RunManifest, this is a candidate for review, not a played run).
 *
 * Objective reproducibility: every field the objective needs to be
 * recomputed exactly is recorded here (fixture hash, penalty strength, seed,
 * iteration budget) — see `runCalibration.test.ts`'s recompute-and-match
 * test.
 */
import { createHash } from 'node:crypto';
import { canonicalJson } from '../data/runManifest';

export class CandidateManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CandidateManifestError';
  }
}

export interface CandidateParameterManifestDraft {
  readonly schemaVersion: 1;
  readonly seed: number;
  readonly maxSweeps: number;
  readonly penaltyStrength: number;
  readonly trainingFixture: { readonly incidentId: string; readonly manifestSha256: string };
  readonly candidate: Readonly<Record<string, number>>;
  readonly objective: { readonly trainingLoss: number; readonly penalty: number; readonly total: number };
  readonly trajectory: readonly { readonly sweep: number; readonly theta: Readonly<Record<string, number>>; readonly objective: number }[];
  readonly clampedProposals: number;
  readonly sweepsUsed: number;
  readonly boundarySuspect: readonly string[];
}

export interface CandidateParameterManifest extends CandidateParameterManifestDraft {
  /** `cal1-<24 lowercase hex>`, derived from the canonical JSON of every other field. */
  readonly id: string;
}

const DRAFT_KEYS = [
  'schemaVersion', 'seed', 'maxSweeps', 'penaltyStrength', 'trainingFixture', 'candidate',
  'objective', 'trajectory', 'clampedProposals', 'sweepsUsed', 'boundarySuspect',
] as const;

/** Deterministic id: sha256 of the canonical draft, truncated — same convention as RunManifest/EnsembleManifest ids. */
export function finalizeCandidateManifest(draft: CandidateParameterManifestDraft): CandidateParameterManifest {
  const digest = createHash('sha256').update(canonicalJson(draft)).digest('hex');
  return { ...draft, id: `cal1-${digest.slice(0, 24)}` };
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CandidateManifestError(`${label} is malformed`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new CandidateManifestError(`${label} has unsupported or missing fields`);
  }
}

/** Strict parser (exactKeys pattern) that also re-derives and checks the id, matching the repo-wide manifest convention. */
export function parseCandidateParameterManifest(value: unknown): CandidateParameterManifest {
  const source = record(value, 'candidate manifest');
  exactKeys(source, [...DRAFT_KEYS, 'id'], 'candidate manifest');
  if (source.schemaVersion !== 1) throw new CandidateManifestError('candidate manifest schemaVersion must be 1');
  if (typeof source.id !== 'string' || !/^cal1-[a-f0-9]{24}$/.test(source.id)) throw new CandidateManifestError('candidate manifest id is malformed');
  const { id: _id, ...draftFields } = source;
  const draft = draftFields as unknown as CandidateParameterManifestDraft;
  const expected = finalizeCandidateManifest(draft);
  if (expected.id !== source.id) throw new CandidateManifestError('candidate manifest id does not match its canonical content');
  return { ...draft, id: source.id };
}
