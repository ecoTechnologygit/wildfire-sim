import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../rng';
import { rothermelResult, rothermelSpreadRateMPerMin } from '../rothermel';
import { FBFM } from '../types';
import {
  ALBINI_SURFACE_FUEL_METADATA,
  DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S,
  FBFM40_ALBINI_APPROXIMATION_DISCLOSURE,
  EMBER_EVENT_CAPACITY,
  EmberCalibrationProvenanceCode,
  EmberDiagnosticReasonCode,
  EmberAlbiniModelCode,
  EmberEventOutcome,
  EmberEventRing,
  RANDOM_FRONT,
  SPHERICAL_PROXY_DISCLOSURE,
  albiniMaximumDistanceM,
  approximateAlbiniSurfaceFuelModelForFbfm40,
  expectedEmberCandidates,
  isDouglasFirEligibleEvt,
  randomFrontParameters,
  sampleConditionalRandomFrontDistanceM,
  samplePoisson,
} from '../spotting';

describe('research-only deterministic ember contracts', () => {
  it('uses the cited Douglas-fir emission rate and stable Poisson draws across zero, small, and large lambda', () => {
    expect(DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S).toBe(3.22);
    expect(expectedEmberCandidates(2, 30, 10)).toBeCloseTo(1932, 12);
    expect(expectedEmberCandidates(0, 30, 10)).toBe(0);
    expect(samplePoisson(0, mulberry32(1))).toBe(0);
    expect(samplePoisson(3.22, mulberry32(9))).toBe(samplePoisson(3.22, mulberry32(9)));
    const large = samplePoisson(1932, mulberry32(73));
    expect(large).toBeGreaterThan(1700);
    expect(large).toBeLessThan(2200);
    expect(large).not.toBe(1_000_000);
  });

  it('exposes Byram intensity from the same typed Rothermel result as directional ROS', () => {
    const result = rothermelResult(FBFM.GR2, 6, 7, 8, 1, 1, 0, 0, 0, 1, 1, 0);
    expect(result.byramFirelineIntensityMWPerM).toBeGreaterThan(0);
    expect(result.spreadRateMPerMin).toBeCloseTo(rothermelSpreadRateMPerMin(FBFM.GR2, 6, 7, 8, 1, 1, 0, 0, 0, 1, 1, 0), 12);
  });

  it('uses selected Albini Table-4 surface-fire coefficients, source-domain rejection, and conditional RandomFront caps', () => {
    expect(ALBINI_SURFACE_FUEL_METADATA['short-grass']).toMatchObject({ coefficientASeconds: 162, exponentB: -1.456 });
    expect(ALBINI_SURFACE_FUEL_METADATA['mature-chaparral']).toMatchObject({ coefficientASeconds: 83.9, exponentB: -1.04 });
    // Albini worked examples: short grass ≈0.26 km; chaparral ≈1.90 km.
    expect(albiniMaximumDistanceM(2, 5, 'short-grass')).toBeCloseTo(260, -1);
    expect(albiniMaximumDistanceM(50, 20, 'mature-chaparral')).toBeCloseTo(1900, -2);
    expect(albiniMaximumDistanceM(2, 4.99, 'short-grass')).toBe(0);
    expect(albiniMaximumDistanceM(2, 30.01, 'short-grass')).toBe(0);
    expect(RANDOM_FRONT).toMatchObject({ rhoAirKgM3: 1.2, rhoFuelKgM3: 542, dragCoefficient: .45, percentileZ: .45, gravityMps2: 9.8, heatCombustionMJkg: 18.620, radiusM: .002 });
    expect(SPHERICAL_PROXY_DISCLOSURE).toBe('RESEARCH-ONLY · SPHERICAL-PROXY');
    const parameters = randomFrontParameters(1000, 15);
    expect(parameters).not.toBeNull();
    const dmax = albiniMaximumDistanceM(1000, 15);
    for (let i = 0; i < 16; i++) {
      const distance = sampleConditionalRandomFrontDistanceM(parameters!, dmax, mulberry32(i + 1));
      expect(distance).not.toBeNull();
      expect(distance!).toBeGreaterThanOrEqual(0);
      expect(distance!).toBeLessThanOrEqual(dmax);
    }
    expect(sampleConditionalRandomFrontDistanceM(parameters!, 0, mulberry32(1))).toBeNull();
    expect(randomFrontParameters(0, 15)).toBeNull();
    expect(randomFrontParameters(20, 0)).toBeNull();
  });

  it('retains the existing FBFM40 selection only as a non-operational Albini approximation', () => {
    expect(FBFM40_ALBINI_APPROXIMATION_DISCLOSURE).toBe('FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION');
    expect(approximateAlbiniSurfaceFuelModelForFbfm40(FBFM.GR2)).toMatchObject({
      model: 'short-grass',
      modelCode: EmberAlbiniModelCode.ShortGrass,
      disclosure: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE,
    });
    expect(approximateAlbiniSurfaceFuelModelForFbfm40(FBFM.SB4)).toMatchObject({
      model: 'medium-conifer-slash',
      modelCode: EmberAlbiniModelCode.MediumConiferSlash,
      disclosure: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE,
    });
    expect(approximateAlbiniSurfaceFuelModelForFbfm40(FBFM.TU1)).toBeNull();
  });

  it('matches published RandomFront μ/σ vectors before truncating each conditional landing sample', () => {
    const low = randomFrontParameters(10, 5);
    const high = randomFrontParameters(100, 8);
    expect(low).toMatchObject({
      loftableRadiusM: expect.closeTo(.014499403804966633, 14),
      loftHeightM: expect.closeTo(414.75225081163063, 10),
      muM: expect.closeTo(16.033621152628697, 12),
      sigma: expect.closeTo(7.945668375126518, 12),
    });
    expect(high).toMatchObject({
      loftableRadiusM: expect.closeTo(.06730027079517577, 14),
      loftHeightM: expect.closeTo(19251.09416083032, 9),
      muM: expect.closeTo(744.2147690441903, 10),
      sigma: expect.closeTo(8.990120884561485, 12),
    });
    expect(randomFrontParameters(.1, 5)).toBeNull();
    expect(randomFrontParameters(10, Number.NaN)).toBeNull();
  });

  it('retains typed EVT provenance and overwrites the fixed ring oldest-first without per-write lookup storage', () => {
    expect(isDouglasFirEligibleEvt(7018)).toBe(true);
    expect(isDouglasFirEligibleEvt(9999)).toBe(false);
    const events = new EmberEventRing();
    for (let tick = 0; tick <= EMBER_EVENT_CAPACITY; tick++) {
      events.push(tick, tick, tick + 1, tick, 1, 2, 7035, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Ignited, EmberDiagnosticReasonCode.Ignited, EmberAlbiniModelCode.MediumConiferSlash);
    }
    expect(events.size).toBe(EMBER_EVENT_CAPACITY);
    expect(events.entries()[0]).toMatchObject({ tick: 1, evtCode: 7035, provenance: 'GROUP-LEVEL ELIGIBILITY', reason: 'ignited', albiniModel: 'medium-conifer-slash', albiniMapping: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE });
    expect(events.entries().at(-1)).toMatchObject({ tick: EMBER_EVENT_CAPACITY, transport: SPHERICAL_PROXY_DISCLOSURE, albiniMapping: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE });
  });
});
