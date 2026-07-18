/**
 * Explicit, reviewed adoption-evidence script (T15) — the ONLY place besides
 * T7's own `scripts/historicalFixtures.ts` that touches the held-out
 * fixture for calibration purposes, and the only place that evaluates it.
 * Never imported by anything under `src/engine/calibration/`'s optimizer
 * path (see `calibrationHygiene.test.ts`).
 *
 * Scores the held-out fixture once at literature defaults (the "old" score)
 * and once at the candidate's spreadScale (the "new" score — evaluated
 * exactly once per candidate), then runs `adoptionGate.ts`. Prints the full
 * adoption record: this is the evidence a human pastes into the reviewed
 * commit that edits `src/engine/calibration/adoptedManifest.ts`. This
 * script does NOT adopt anything automatically.
 *
 *   node scripts/run.mjs scripts/seedCalibrationAdoption.ts <candidate-manifest.json>
 */
import { readFileSync } from 'node:fs';
import { evaluateAdoptionCandidate } from '../src/engine/calibration/adoptionGate';
import { parseCandidateParameterManifest } from '../src/engine/calibration/candidate';
import { scoreTrainingReplay } from '../src/engine/calibration/replayAdapter';
import { CALIBRATION_SCHEMA_V1, findParameter } from '../src/engine/calibration/schema';
import { canonicalJson } from '../src/engine/data/runManifest';
import { validateHeldOutRatchet } from '../src/engine/validation/ratchet';
import type { HeldOutRatchet } from '../src/engine/validation/types';
import { loadCatalog } from './historicalFixtures';

const candidatePath = process.argv[2];
if (!candidatePath) {
  process.stderr.write('usage: node scripts/run.mjs scripts/seedCalibrationAdoption.ts <candidate-manifest.json>\n');
  process.exit(2);
}
const candidate = parseCandidateParameterManifest(JSON.parse(readFileSync(candidatePath, 'utf8')));

const catalog = loadCatalog();
if (candidate.trainingFixture.manifestSha256 !== catalog.training.manifestSha256) {
  process.stderr.write('FAIL: candidate manifest was fit against a different training fixture than the one currently committed.\n');
  process.exit(1);
}

const ratchet = JSON.parse(readFileSync(catalog.ratchetPath, 'utf8')) as HeldOutRatchet;
validateHeldOutRatchet(ratchet);

const literatureSpreadScale = findParameter(CALIBRATION_SCHEMA_V1, 'spreadScale').default;
const oldHeldOutScores = await scoreTrainingReplay(catalog.heldOut, literatureSpreadScale);
const newHeldOutScores = await scoreTrainingReplay(catalog.heldOut, candidate.candidate.spreadScale);

const evaluation = evaluateAdoptionCandidate({ candidateManifestId: candidate.id, oldHeldOutScores, newHeldOutScores }, ratchet);
const record = { candidateManifestId: candidate.id, oldHeldOutScores, newHeldOutScores, evaluation };

process.stdout.write(`${canonicalJson(record)}\n`);
process.stderr.write(
  `${evaluation.adoptable ? 'ADOPTABLE' : 'NOT ADOPTABLE'} — held-out ${evaluation.improved ? 'improved' : 'did not improve'} on every metric, ratchet ${evaluation.ratchetPassed ? 'passed' : 'failed'}.\n` +
    'This record is evidence only. Adoption requires a reviewed commit editing src/engine/calibration/adoptedManifest.ts.\n',
);
if (!evaluation.adoptable) process.exit(1);
