import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../rng';
import { rothermelResult, rothermelSpreadRateMPerMin } from '../rothermel';
import { FBFM } from '../types';
import {
  DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S,
  EMBER_EVENT_CAPACITY,
  EmberEventOutcome,
  EmberEventRing,
  RANDOM_FRONT,
  SPHERICAL_PROXY_DISCLOSURE,
  albiniMaximumDistanceM,
  expectedEmberCandidates,
  isDouglasFirEligibleEvt,
  randomFrontParameters,
  sampleConditionalRandomFrontDistanceM,
  samplePoisson,
} from '../spotting';

describe('research-only deterministic ember contracts', () => {
  it('uses the cited Douglas-fir emission rate with MW per metre × cell metres', () => {
    expect(DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S).toBe(3.22);
    expect(expectedEmberCandidates(2, 30, 10)).toBeCloseTo(1932, 12);
    expect(expectedEmberCandidates(0, 30, 10)).toBe(0);
    expect(samplePoisson(0, mulberry32(1))).toBe(0);
    expect(samplePoisson(3.22, mulberry32(9))).toBe(samplePoisson(3.22, mulberry32(9)));
  });
  it('exposes Byram intensity from the same typed Rothermel result as directional ROS', () => {
    const result = rothermelResult(FBFM.GR2, 6, 7, 8, 1, 1, 0, 0, 0, 1, 1, 0);
    expect(result.byramFirelineIntensityMWPerM).toBeGreaterThan(0);
    expect(result.spreadRateMPerMin).toBeCloseTo(rothermelSpreadRateMPerMin(FBFM.GR2, 6, 7, 8, 1, 1, 0, 0, 0, 1, 1, 0), 12);
  });

  it('keeps RandomFront samples conditional under the Albini maximum and discloses its spherical proxy', () => {
    expect(RANDOM_FRONT).toMatchObject({ rhoAirKgM3: 1.2, rhoFuelKgM3: 542, dragCoefficient: .45, percentileZ: .45, gravityMps2: 9.8, heatCombustionMJkg: 18.620, radiusM: .002 });
    expect(SPHERICAL_PROXY_DISCLOSURE).toBe('RESEARCH-ONLY · SPHERICAL-PROXY');
    const parameters = randomFrontParameters(1000, 15);
    expect(parameters).not.toBeNull();
    const dmax = albiniMaximumDistanceM(1000, 15);
    expect(dmax).toBeGreaterThan(0);
    for (let i = 0; i < 16; i++) {
      const distance = sampleConditionalRandomFrontDistanceM(parameters!, dmax, mulberry32(i + 1));
      expect(distance).not.toBeNull();
      expect(distance!).toBeGreaterThanOrEqual(0);
      expect(distance!).toBeLessThanOrEqual(dmax);
    }
    expect(randomFrontParameters(0, 15)).toBeNull();
    expect(randomFrontParameters(20, 0)).toBeNull();
    expect(albiniMaximumDistanceM(0, 15)).toBe(0);
  });

  it('accepts only immutable Douglas-fir ecological groups and overwrites the fixed event ring oldest-first', () => {
    expect(isDouglasFirEligibleEvt(7018)).toBe(true);
    expect(isDouglasFirEligibleEvt(9999)).toBe(false);
    const events = new EmberEventRing();
    for (let tick = 0; tick <= EMBER_EVENT_CAPACITY; tick++) {
      events.push(tick, tick, tick + 1, tick, 1, 2, true, EmberEventOutcome.Ignited, 'ignited');
    }
    expect(events.size).toBe(EMBER_EVENT_CAPACITY);
    const retained = events.entries();
    expect(retained).toHaveLength(EMBER_EVENT_CAPACITY);
    expect(retained[0]!.tick).toBe(1);
    expect(retained.at(-1)!.tick).toBe(EMBER_EVENT_CAPACITY);
    expect(retained.at(-1)!.transport).toBe(SPHERICAL_PROXY_DISCLOSURE);
  });
});
