import type { SpreadFactor } from '../factors';

/**
 * Fuel moisture damping. Two inputs multiply:
 *  - ambient relative humidity (env), via the heuristic 1 − 0.75·(RH)^1.3
 *  - per-cell moisture raster (grid layer, 0 today; future: NFDRS dead fuel
 *    moisture or precipitation-derived raster)
 *
 * At RH 10% → ~0.96 (near-neutral), RH 50% → ~0.77, RH 100% → 0.25.
 *
 * Ambient RH input is source-local, from a MANUAL constant or Open-Meteo
 * forecast. It is a heuristic and is not dead-fuel moisture.
 */
export const moistureFactor: SpreadFactor = {
  id: 'moisture',
  label: 'Fuel moisture',
  description: 'Humidity and wet fuels damp ignition probability.',
  source: { name: 'Manual ambient RH · Open-Meteo forecast', mode: 'live', url: 'https://open-meteo.com/' },
  defaultWeight: 1,
  influence(ctx, _fromIdx, toIdx) {
    const rh = Math.max(0, Math.min(1, ctx.env.relHumidityPct / 100));
    const ambient = 1 - 0.75 * Math.pow(rh, 1.3);
    return ambient * (1 - ctx.grid.moisture[toIdx]);
  },
};
