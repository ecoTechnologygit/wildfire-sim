import { describe, expect, it } from 'vitest';
import {
  CROWN_EVENT_CAPACITY,
  CROWN_INITIATION_DISCLOSURE,
  CROWN_MIXED_VINTAGE_PROVENANCE,
  CrownClassification,
  CrownDiagnosticReasonCode,
  CrownEventRing,
  MW_PER_M_TO_KW_PER_M,
  byramIntensityKWPerM,
  classifyCrownInitiation,
  vanWagnerCriticalIntensityKWPerM,
} from '../crown';

describe('Van Wagner crown initiation physics', () => {
  it.each([
    [1, 0.001],
    [5, 0.011180339887498949],
    [10, 0.0316227766016838],
  ])('matches the cited Icrit reference vector for CBH %s m', (canopyBaseHeightM, expectedKWPerM) => {
    expect(vanWagnerCriticalIntensityKWPerM(canopyBaseHeightM)).toBeCloseTo(expectedKWPerM, 14);
  });

  it('converts the typed Rothermel Byram MW/m value explicitly to Van Wagner kW/m', () => {
    expect(MW_PER_M_TO_KW_PER_M).toBe(1_000);
    expect(byramIntensityKWPerM(1.234)).toBe(1_234);
  });

  it('classifies immediately below the threshold as surface-only and equality/above as initiated', () => {
    const criticalKWPerM = vanWagnerCriticalIntensityKWPerM(5);
    expect(classifyCrownInitiation(5, (criticalKWPerM - 1e-9) / 1_000)).toMatchObject({
      classification: CrownClassification.SurfaceOnly,
      reason: CrownDiagnosticReasonCode.SurfaceOnly,
    });
    expect(classifyCrownInitiation(5, criticalKWPerM / 1_000)).toMatchObject({
      classification: CrownClassification.CrownInitiated,
      reason: CrownDiagnosticReasonCode.CrownInitiated,
      intensityKWPerM: criticalKWPerM,
      criticalIntensityKWPerM: criticalKWPerM,
    });
    expect(classifyCrownInitiation(5, (criticalKWPerM + 1e-9) / 1_000).classification)
      .toBe(CrownClassification.CrownInitiated);
  });

  it('fails closed with distinct unavailable, invalid-CBH, and invalid-intensity reasons', () => {
    expect(classifyCrownInitiation(5, 1, false).reason).toBe(CrownDiagnosticReasonCode.CanopyDataUnavailable);
    expect(classifyCrownInitiation(Number.NaN, 1).reason).toBe(CrownDiagnosticReasonCode.InvalidCanopyBaseHeight);
    expect(classifyCrownInitiation(0, 1).reason).toBe(CrownDiagnosticReasonCode.InvalidCanopyBaseHeight);
    expect(classifyCrownInitiation(5, 0).reason).toBe(CrownDiagnosticReasonCode.InvalidByramIntensity);
    expect(classifyCrownInitiation(5, Number.POSITIVE_INFINITY).reason).toBe(CrownDiagnosticReasonCode.InvalidByramIntensity);
  });
});

describe('crown threshold event ring', () => {
  it('retains exactly 4,096 typed events and deterministically overwrites the oldest', () => {
    const ring = new CrownEventRing();
    for (let tick = 0; tick < CROWN_EVENT_CAPACITY + 7; tick++) {
      ring.push(
        tick,
        tick + 100,
        5,
        tick / 1_000,
        0.011180339887498949,
        CrownClassification.CrownInitiated,
        CrownDiagnosticReasonCode.CrownInitiated,
      );
    }
    const entries = ring.entries();
    expect(ring.size).toBe(CROWN_EVENT_CAPACITY);
    expect(entries).toHaveLength(CROWN_EVENT_CAPACITY);
    expect(entries[0]).toMatchObject({
      tick: 7,
      sourceCell: 107,
      provenance: CROWN_MIXED_VINTAGE_PROVENANCE,
      disclosure: CROWN_INITIATION_DISCLOSURE,
    });
    expect(entries.at(-1)).toMatchObject({ tick: CROWN_EVENT_CAPACITY + 6, sourceCell: CROWN_EVENT_CAPACITY + 106 });
    expect(ring.tick).toBeInstanceOf(Int32Array);
    expect(ring.canopyBaseHeightM).toBeInstanceOf(Float32Array);
    expect(ring.classification).toBeInstanceOf(Uint8Array);
    expect(ring.provenance.every((value) => value === 1)).toBe(true);
  });

  it('clears logical ordering without reallocating typed storage', () => {
    const ring = new CrownEventRing();
    const ticks = ring.tick;
    ring.push(1, 2, 3, 4, 5, CrownClassification.SurfaceOnly, CrownDiagnosticReasonCode.SurfaceOnly);
    ring.clear();
    expect(ring.size).toBe(0);
    expect(ring.entries()).toEqual([]);
    expect(ring.tick).toBe(ticks);
  });
});
