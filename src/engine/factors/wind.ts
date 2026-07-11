import type { SpreadFactor } from '../factors';
import type { EnvironmentState } from '../types';

/**
 * Wind-driven anisotropy, after the cellular-automaton wildfire model of
 * Alexandridis et al. (2008):
 *
 *   m = exp(c1·V) · exp(c2·V·(cosθ − 1))
 *
 * V = wind speed (m/s), θ = angle between wind vector and spread direction.
 * Downwind spread is boosted (exp(c1·V)), upwind strongly suppressed.
 *
 * Input today: manual dial in the Environment panel.
 * Planned upgrade: Open-Meteo point forecast for the grid center.
 */
const C1 = 0.045;
const C2 = 0.131;

let cachedEnv: EnvironmentState | null = null;
let windE = 0;
let windN = 0;

export const windFactor: SpreadFactor = {
  id: 'wind',
  label: 'Wind',
  description: 'Boosts downwind spread, suppresses upwind spread (Alexandridis et al. 2008).',
  source: { name: 'Manual · Open-Meteo planned', mode: 'manual', url: 'https://open-meteo.com/' },
  defaultWeight: 1,
  influence(ctx, _fromIdx, _toIdx, dir) {
    const v = ctx.env.windSpeedMps;
    if (v <= 0.01) return 1;
    if (ctx.env !== cachedEnv) {
      // Convert meteorological "blowing FROM" to a "blowing TOWARD" unit vector.
      const towardRad = (((ctx.env.windFromDeg + 180) % 360) * Math.PI) / 180;
      windE = Math.sin(towardRad);
      windN = Math.cos(towardRad);
      cachedEnv = ctx.env;
    }
    const cosTheta = windE * dir.ue + windN * dir.un;
    return Math.exp(C1 * v + C2 * v * (cosTheta - 1));
  },
};
