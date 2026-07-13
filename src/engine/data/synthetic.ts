import { fbm2 } from '../noise';
import { deriveSeed } from '../rng';
import { FBFM } from '../types';
import type { LayerProvider } from './providers';
import type { SimGrid } from '../grid';

/** Synthetic fuel fallback plus controlled elevation providers for tests/calibration. */


export const syntheticFuel: LayerProvider = {
  id: 'fuel-synthetic',
  source: { name: 'Synthetic vegetation mosaic', mode: 'synthetic', note: 'Stand-in for LANDFIRE FBFM40' },
  fill(grid: SimGrid) {
    const vegSeed = deriveSeed(grid.seed, 2);
    const wetSeed = deriveSeed(grid.seed, 3);
    const urbSeed = deriveSeed(grid.seed, 4);
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const i = r * grid.cols + c;
        const veg = fbm2(vegSeed, c / 22, r / 22, 4);
        const wet = fbm2(wetSeed, c / 30 + 53, r / 30 + 53, 4);
        const urb = fbm2(urbSeed, c / 18 + 97, r / 18 + 97, 3);
        const elev = grid.elevation[i];

        // Elevation-banded FBFM40 mosaic: grass valleys, chaparral belts,
        // timbered highlands, rocky ridges.
        let fuel: number;
        if (wet > 0.76) fuel = FBFM.NB8;
        else if (urb > 0.8 && elev < 520) fuel = FBFM.NB1;
        else if (elev > 1080) fuel = FBFM.NB9;
        else if (elev < 520) fuel = veg < 0.45 ? FBFM.GR2 : FBFM.GS2;
        else if (elev < 820) fuel = veg < 0.35 ? FBFM.GR2 : veg < 0.62 ? FBFM.SH5 : FBFM.TU1;
        else fuel = veg < 0.5 ? FBFM.TL8 : FBFM.TL3;
        grid.fuel[i] = fuel;
      }
    }
  },
};

/** Explicit deterministic Scott & Burgan test/calibration fixture; never production wiring. */
export const benchmarkDeadFuelMoisture: LayerProvider = {
  id: 'dead-fuel-moisture-benchmark-fixture',
  source: { name: 'TEST FIXTURE · 6% / 7% / 8% dead-fuel moisture', mode: 'synthetic', note: 'Controlled tests and calibration only; production is live gridMET/NBM/NFDRS4' },
  fill(grid: SimGrid) {
    grid.deadFuelMoisture1hPct.fill(6);
    grid.deadFuelMoisture10hPct.fill(7);
    grid.deadFuelMoisture100hPct.fill(8);
  },
};


/* ── Controlled providers for tests and calibration ─────────────────────── */

export function uniformElevation(valueM = 500): LayerProvider {
  return {
    id: 'elevation-uniform',
    source: { name: 'Uniform elevation', mode: 'synthetic' },
    fill(grid) {
      grid.elevation.fill(valueM);
    },
  };
}

/** Linear ramp: elevation increases toward the north (row 0) or the east. */
export function rampElevation(mPerCell: number, axis: 'north' | 'east'): LayerProvider {
  return {
    id: `elevation-ramp-${axis}`,
    source: { name: 'Ramp elevation', mode: 'synthetic' },
    fill(grid) {
      for (let r = 0; r < grid.rows; r++) {
        for (let c = 0; c < grid.cols; c++) {
          const steps = axis === 'north' ? grid.rows - 1 - r : c;
          grid.elevation[r * grid.cols + c] = 300 + steps * mPerCell;
        }
      }
    },
  };
}

export function uniformFuel(fuelId: number): LayerProvider {
  return {
    id: 'fuel-uniform',
    source: { name: 'Uniform fuel', mode: 'synthetic' },
    fill(grid) {
      grid.fuel.fill(fuelId);
    },
  };
}

export function uniformDeadFuelMoisture(
  oneHourPct: number,
  tenHourPct: number,
  hundredHourPct: number,
): LayerProvider {
  return {
    id: 'dead-fuel-moisture-uniform',
    source: { name: 'Uniform dead-fuel moisture', mode: 'synthetic' },
    fill(grid) {
      grid.deadFuelMoisture1hPct.fill(oneHourPct);
      grid.deadFuelMoisture10hPct.fill(tenHourPct);
      grid.deadFuelMoisture100hPct.fill(hundredHourPct);
    },
  };
}
