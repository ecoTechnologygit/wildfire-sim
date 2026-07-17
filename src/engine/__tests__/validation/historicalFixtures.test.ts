import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateFixtureSeparation, validateHistoricalReplayManifest } from '../../validation/manifest';
import { validateHeldOutRatchet } from '../../validation/ratchet';
import type { HeldOutRatchet, HistoricalReplayManifest } from '../../validation/types';

const ROOT = join(__dirname, '..', '..', '__fixtures__', 'historical');
const index = JSON.parse(readFileSync(join(ROOT, 'index.json'), 'utf8')) as { manifests: string[]; ratchet: string; evidence: string[] };
const manifestBytes = index.manifests.map((relative) => readFileSync(join(ROOT, relative)));
const manifests = manifestBytes.map((bytes) => JSON.parse(bytes.toString('utf8')) as HistoricalReplayManifest);
const roots = index.manifests.map((relative) => join(ROOT, relative, '..'));

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

describe('committed historical fixtures', () => {
  it('commits two schema-valid, role-separated Northern California incidents', () => {
    expect(() => validateFixtureSeparation(manifests)).not.toThrow();
    const byRole = Object.fromEntries(manifests.map((manifest) => [manifest.role, manifest]));
    expect(byRole['training'].incidentId).toBe('2018-CASHF-001223');
    expect(byRole['held-out'].incidentId).toBe('2018-CASHF-001444');
    for (const manifest of manifests) {
      expect(manifest.vegetation).toBe('Douglas-fir forest');
      expect(manifest.observed.length).toBeGreaterThanOrEqual(2);
      expect(manifest.provenance.source).toContain('GeoMAC');
    }
  });

  it('pins every referenced artifact byte-for-byte', () => {
    for (const [fixtureIndex, manifest] of manifests.entries()) {
      const root = roots[fixtureIndex];
      for (const artifact of Object.values(manifest.inputs)) {
        expect(sha256(readFileSync(join(root, artifact.path)))).toBe(artifact.sha256);
      }
      for (const observation of manifest.observed) {
        const zipName = observation.sourceUrl.split('/').pop()!;
        expect(sha256(readFileSync(join(root, 'raw', zipName)))).toBe(observation.sha256);
        expect(observation.archiveUrl).toContain('web.archive.org');
        expect(Date.parse(observation.sourceAttributeTimestamp)).toBe(Date.parse(observation.timestamp));
      }
    }
  });

  it('sizes derived engine inputs exactly to each manifest grid', () => {
    for (const [fixtureIndex, manifest] of manifests.entries()) {
      const size = manifest.grid.rows * manifest.grid.cols;
      const root = roots[fixtureIndex];
      expect(readFileSync(join(root, manifest.inputs.terrain.path)).length).toBe(size * 4);
      expect(readFileSync(join(root, manifest.inputs.fuel.path)).length).toBe(size);
      expect(readFileSync(join(root, manifest.inputs.moisture.path)).length).toBe(size * 12);
      const snapshotOffsets = manifest.observed.map((observation) => (Date.parse(observation.timestamp) - Date.parse(manifest.ignitionTime)) / 60_000);
      for (const offset of snapshotOffsets) expect(Number.isInteger(offset / manifest.tickMinutes)).toBe(true);
    }
  });

  it('commits the license evidence chain', () => {
    for (const relative of index.evidence) expect(readFileSync(join(ROOT, relative)).length).toBeGreaterThan(0);
    const licenseEvidence = readFileSync(join(ROOT, 'evidence', 'perimeters_dd83_METADATA.htm'));
    expect(sha256(licenseEvidence)).toBe('26854845c4ed80993ac4afeee42e6d758bdf94e0002fbc8485608961778d6a0f');
    const text = licenseEvidence.toString('latin1');
    expect(text).toContain('<dt><em>Access_Constraints:</em>  None</dt>');
    expect(text).toContain('<dt><em>Use_Constraints:</em>  None</dt>');
  });

  it('pins the held-out ratchet to the committed held-out manifest, untouched by training', () => {
    const ratchet = JSON.parse(readFileSync(join(ROOT, index.ratchet), 'utf8')) as HeldOutRatchet;
    expect(() => validateHeldOutRatchet(ratchet)).not.toThrow();
    const heldOutIndex = manifests.findIndex((manifest) => manifest.role === 'held-out');
    expect(ratchet.fixtureHashes).toEqual([sha256(manifestBytes[heldOutIndex])]);
    const trainingIndex = manifests.findIndex((manifest) => manifest.role === 'training');
    expect(ratchet.fixtureHashes).not.toContain(sha256(manifestBytes[trainingIndex]));
    for (const manifest of manifests) expect(() => validateHistoricalReplayManifest(manifest)).not.toThrow();
    for (const floor of [ratchet.iou.macroFloor, ...Object.values(ratchet.iou.perTimestampFloors)]) expect(floor).toBeGreaterThan(0);
  });
});
