import { describe, expect, it } from 'vitest';
import { CrownClassification, CrownDiagnosticReasonCode, CrownEventRing } from '../crown';
import { EmberAlbiniModelCode, EmberCalibrationProvenanceCode, EmberDiagnosticReasonCode, EmberEventOutcome, EmberEventRing } from '../spotting';

/**
 * T17 (continuation): dedicated coverage for the version-gated ring snapshot
 * mechanism the first pass implemented (crown.ts/spotting.ts + store.ts
 * wiring) but did not yet unit-test directly — the full existing suite only
 * exercised it indirectly via unchanged store-test pass/fail outcomes.
 */
describe('CrownEventRing version gating', () => {
  const push = (ring: CrownEventRing, tick: number): void => {
    ring.push(tick, tick, 3, 100, 50, CrownClassification.CrownInitiated, CrownDiagnosticReasonCode.CrownInitiated);
  };

  it('push bumps version', () => {
    const ring = new CrownEventRing();
    const v0 = ring.version;
    push(ring, 0);
    expect(ring.version).not.toBe(v0);
    const v1 = ring.version;
    push(ring, 1);
    expect(ring.version).not.toBe(v1);
  });

  it('clear bumps version, including on an already-empty ring', () => {
    const ring = new CrownEventRing();
    const v0 = ring.version;
    ring.clear();
    expect(ring.version).not.toBe(v0);
    push(ring, 0);
    const v1 = ring.version;
    ring.clear();
    expect(ring.version).not.toBe(v1);
    expect(ring.size).toBe(0);
  });

  it('snapshot() reuses the previous array identity iff the version has not changed since the last call', () => {
    const ring = new CrownEventRing();
    push(ring, 0);
    const first = ring.snapshot();
    const second = ring.snapshot(); // no push/clear between calls: version unchanged
    expect(second).toBe(first);

    push(ring, 1); // version changed
    const third = ring.snapshot();
    expect(third).not.toBe(first);
    expect(third).toHaveLength(2);

    const fourth = ring.snapshot(); // quiet again: identity stable
    expect(fourth).toBe(third);

    ring.clear(); // clear also changes version, even though content becomes empty
    const fifth = ring.snapshot();
    expect(fifth).not.toBe(third);
    expect(fifth).toHaveLength(0);
  });

  it('snapshot() content matches entries() content exactly (only identity/allocation behavior differs)', () => {
    const ring = new CrownEventRing();
    push(ring, 0);
    push(ring, 1);
    expect(ring.snapshot()).toEqual(ring.entries());
  });
});

describe('EmberEventRing version gating', () => {
  const push = (ring: EmberEventRing, tick: number): void => {
    ring.push(tick, tick, tick + 1, 12.5, 3.2, 4.1, 101, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Ignited, EmberDiagnosticReasonCode.Ignited, EmberAlbiniModelCode.None);
  };

  it('push bumps version', () => {
    const ring = new EmberEventRing();
    const v0 = ring.version;
    push(ring, 0);
    expect(ring.version).not.toBe(v0);
    const v1 = ring.version;
    push(ring, 1);
    expect(ring.version).not.toBe(v1);
  });

  it('clear bumps version, including on an already-empty ring', () => {
    const ring = new EmberEventRing();
    const v0 = ring.version;
    ring.clear();
    expect(ring.version).not.toBe(v0);
    push(ring, 0);
    const v1 = ring.version;
    ring.clear();
    expect(ring.version).not.toBe(v1);
    expect(ring.size).toBe(0);
  });

  it('snapshot() reuses the previous array identity iff the version has not changed since the last call', () => {
    const ring = new EmberEventRing();
    push(ring, 0);
    const first = ring.snapshot();
    const second = ring.snapshot();
    expect(second).toBe(first);

    push(ring, 1);
    const third = ring.snapshot();
    expect(third).not.toBe(first);
    expect(third).toHaveLength(2);

    const fourth = ring.snapshot();
    expect(fourth).toBe(third);

    ring.clear();
    const fifth = ring.snapshot();
    expect(fifth).not.toBe(third);
    expect(fifth).toHaveLength(0);
  });

  it('snapshot() content matches entries() content exactly (only identity/allocation behavior differs)', () => {
    const ring = new EmberEventRing();
    push(ring, 0);
    push(ring, 1);
    expect(ring.snapshot()).toEqual(ring.entries());
  });
});
