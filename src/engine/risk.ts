import type { EnvironmentState } from './types';

/**
 * Convergence risk index: a HEURISTIC composite of the currently active
 * environmental drivers, meant to flag when factors are stacking up
 * (hot + dry + windy). It is NOT an official fire danger rating; once NWS /
 * gridMET feeds are wired this should be calibrated against NFDRS outputs.
 */
export type RiskBand = 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';

export interface RiskIndex {
  score: number; // 0..100
  band: RiskBand;
}

/** Allocation-free score used while selecting the representative active-front sample. */
export function computeRiskScore(env: EnvironmentState): number {
  const wind = Math.min(env.windSpeedMps / 25, 1);
  const dryness = 1 - Math.min(Math.max(env.relHumidityPct, 0), 100) / 100;
  const heat = Math.min(Math.max((env.airTempC - 5) / 35, 0), 1);
  return Math.round(100 * (0.45 * wind + 0.35 * dryness + 0.2 * heat));
}

export function computeRisk(env: EnvironmentState): RiskIndex {
  const score = computeRiskScore(env);
  const band: RiskBand =
    score >= 75 ? 'EXTREME' : score >= 50 ? 'HIGH' : score >= 25 ? 'MODERATE' : 'LOW';
  return { score, band };
}
