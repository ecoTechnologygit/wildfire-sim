import type { SpreadFactor } from '../factors';
import { BASE_ROS_M_PER_MIN, FUEL_ROS } from '../types';

/**
 * Fuel differentiation: the receiving cell's Scott & Burgan FBFM40 reference
 * rate of spread, normalized by the factor-neutral baseline (class M,
 * 4.19 m/min). GR2 grass → ×2.8, SH5 chaparral → ×8, TL3 conifer litter →
 * ×0.08. At weight 0 every burnable fuel spreads at the baseline rate;
 * unburnable classes stay hard-gated by the engine regardless.
 *
 * Input today: LANDFIRE LF2024 FBFM40 (live fetch, synthetic fallback).
 */
export const fuelFactor: SpreadFactor = {
  id: 'fuel',
  label: 'Fuel type',
  description: 'FBFM40 class of the receiving cell sets its reference rate of spread (Scott & Burgan 2005).',
  source: { name: 'LANDFIRE LF2024 FBFM40', mode: 'live', url: 'https://landfire.gov/fuel/fbfm40' },
  defaultWeight: 1,
  influence(ctx, _fromIdx, toIdx) {
    return FUEL_ROS[ctx.grid.fuel[toIdx]] / BASE_ROS_M_PER_MIN;
  },
};
