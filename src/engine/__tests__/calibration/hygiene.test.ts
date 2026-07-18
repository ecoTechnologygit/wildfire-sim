/**
 * Proves the calibrate entry point cannot load held-out-role fixtures — a
 * module-level separation, not a convention. Two independent checks:
 *
 *  1. Source-text: every module on the optimizer/training-objective path
 *     never references the held-out fixture directory or T7's dual-role
 *     loader (`scripts/historicalFixtures.ts`, which returns both roles).
 *  2. Behavioral: the training-only loader returns exactly T7's committed
 *     training fixture (role 'training', the Hirz incident) and nothing else
 *     — proven by asserting the module's source contains exactly one
 *     hardcoded manifest path, with no alternative to fall back to.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTrainingFixture } from '../../calibration/trainingFixture';

const CALIBRATION_ROOT = join(__dirname, '..', '..', 'calibration');
const OPTIMIZER_PATH_FILES = ['trainingFixture.ts', 'replayAdapter.ts', 'objective.ts', 'optimizer.ts', 'sensitivity.ts', 'runCalibration.ts', 'schema.ts', 'candidate.ts', 'report.ts'];
const HELD_OUT_MARKERS = ['delta-2018', 'loadCatalog', 'historicalFixtures'];

describe('T15 calibration hygiene: the optimizer path cannot load held-out fixtures', () => {
  it('contains no reference to the held-out fixture directory or T7\'s dual-role catalog loader, anywhere in the optimizer path\'s executable code (comments/prose excluded — they may name what the module deliberately does NOT do)', () => {
    for (const file of OPTIMIZER_PATH_FILES) {
      const source = readFileSync(join(CALIBRATION_ROOT, file), 'utf8');
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const marker of HELD_OUT_MARKERS) {
        expect(code, `${file} code must not reference '${marker}'`).not.toContain(marker);
      }
    }
  });

  it('the held-out fixture and T7\'s dual-role loader are referenced ONLY in the explicit, separate adoption-evidence script (never under src/engine/calibration/)', () => {
    const adoptionScript = readFileSync(join(__dirname, '..', '..', '..', '..', 'scripts', 'seedCalibrationAdoption.ts'), 'utf8');
    expect(adoptionScript).toContain('loadCatalog');
    expect(adoptionScript).toContain('catalog.heldOut');
  });

  it('loadTrainingFixture behaviorally returns only the committed training fixture (role training, Hirz incident) — never held-out', () => {
    const fixture = loadTrainingFixture();
    expect(fixture.manifest.role).toBe('training');
    expect(fixture.manifest.incidentId).toBe('2018-CASHF-001223');
    expect(fixture.manifest.incidentId).not.toBe('2018-CASHF-001444'); // the held-out incident
  });

  it('the training fixture loader module has exactly one hardcoded manifest path (no alternate/held-out path to fall back to)', () => {
    const source = readFileSync(join(CALIBRATION_ROOT, 'trainingFixture.ts'), 'utf8');
    const hardcodedPathMatches = source.match(/'hirz-2018\/manifest\.json'/g) ?? [];
    expect(hardcodedPathMatches).toHaveLength(1);
  });
});
