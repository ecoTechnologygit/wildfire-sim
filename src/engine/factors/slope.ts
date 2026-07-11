import type { SpreadFactor } from '../factors';

/**
 * Terrain slope effect: fire runs uphill (flames preheat upslope fuel).
 * Classic exponential form m = exp(a·θs) with θs the slope angle (degrees)
 * along the spread direction; a = 0.078 (Alexandridis et al. 2008).
 *
 * Input today: synthetic terrain from the elevation provider.
 * Planned upgrade: USGS 3DEP digital elevation model.
 */
const A = 0.078;
const RAD2DEG = 180 / Math.PI;

export const slopeFactor: SpreadFactor = {
  id: 'slope',
  label: 'Terrain slope',
  description: 'Uphill spread accelerates exponentially; downhill spread is damped.',
  source: { name: 'Synthetic DEM · USGS 3DEP planned', mode: 'synthetic', url: 'https://www.usgs.gov/3d-elevation-program' },
  defaultWeight: 1,
  influence(ctx, fromIdx, toIdx, dir) {
    const dz = ctx.grid.elevation[toIdx] - ctx.grid.elevation[fromIdx];
    let slopeDeg = Math.atan2(dz, dir.distM) * RAD2DEG;
    if (slopeDeg > 45) slopeDeg = 45;
    else if (slopeDeg < -45) slopeDeg = -45;
    return Math.exp(A * slopeDeg);
  },
};
