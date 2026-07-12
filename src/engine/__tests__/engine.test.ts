import { describe, expect, it } from 'vitest';
import { SimulationEngine, type EngineOptions } from '../engine';
import { defaultFactors } from '../factors/index';
import type { SpreadFactor } from '../factors';
import { bboxFromCenter, gridConfigFromBBox, SimGrid } from '../grid';
import { applyFbfmRaster } from '../data/landfire';
import {
  rampElevation,
  syntheticFuel,
  uniformElevation,
  uniformFuel,
  zeroMoisture,
} from '../data/synthetic';
import {
  CellState,
  ConstantEnvironmentField,
  DEFAULT_ENV,
  FBFM,
  FUEL_BY_CODE,
  FUEL_MODELS,
  ROS_CLASS_M_PER_MIN,
  type EnvironmentState,
} from '../types';

const SIZE = 48;

function manualField(patch: Partial<EnvironmentState> = {}): ConstantEnvironmentField {
  return new ConstantEnvironmentField({ ...DEFAULT_ENV, ...patch });
}

function makeEngine(opts: {
  seed?: number;
  env?: Partial<EnvironmentState>;
  providers?: EngineOptions['providers'];
  factors?: SpreadFactor[];
  factorOverrides?: EngineOptions['factorOverrides'];
}): SimulationEngine {
  const bbox = bboxFromCenter(39.76, -121.6, SIZE * 60);
  const config = gridConfigFromBBox(bbox, opts.seed ?? 42, SIZE);
  return new SimulationEngine({
    grid: config,
    factors: opts.factors ?? defaultFactors(),
    environmentField: manualField({ windSpeedMps: 0, relHumidityPct: 30, airTempC: 25, windFromDeg: 0, ...opts.env }),
    providers: opts.providers ?? flatGrass(),
    factorOverrides: opts.factorOverrides,
  });
}

/** Uniform, fully burnable world: isolates the factor under test. */
function flatGrass(): EngineOptions['providers'] {
  return { elevation: uniformElevation(500), fuel: uniformFuel(FBFM.GR2), moisture: zeroMoisture };
}

/** 2×2 ignition: a realistic ignition patch that cannot fizzle on one bad roll. */
function igniteBlock(e: SimulationEngine, row: number, col: number): void {
  e.ignite(row, col);
  e.ignite(row, col + 1);
  e.ignite(row + 1, col);
  e.ignite(row + 1, col + 1);
}

function footprint(e: SimulationEngine): number[] {
  const out: number[] = [];
  for (let i = 0; i < e.grid.size; i++) {
    if (e.grid.state[i] !== CellState.Fuel) out.push(i);
  }
  return out;
}

function arraysEqual(a: Uint8Array | Float32Array, b: Uint8Array | Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function centroid(e: SimulationEngine): { row: number; col: number } {
  const cells = footprint(e);
  let row = 0;
  let col = 0;
  for (const i of cells) {
    row += e.grid.rowOf(i);
    col += e.grid.colOf(i);
  }
  return { row: row / cells.length, col: col / cells.length };
}

describe('complete input readiness', () => {
  it('waits for asynchronous moisture and factor preparation before becoming ready', async () => {
    let resolveMoisture = () => {};
    let resolveFactor = () => {};
    const moistureReady = new Promise<void>((resolve) => { resolveMoisture = resolve; });
    const factorReady = new Promise<void>((resolve) => { resolveFactor = resolve; });
    const moisture = {
      id: 'async-moisture',
      source: { name: 'async moisture', mode: 'synthetic' as const },
      fill: () => moistureReady,
    };
    const factor: SpreadFactor = {
      id: 'async-factor',
      label: 'Async factor',
      description: 'Readiness barrier regression factor',
      source: { name: 'async factor', mode: 'synthetic' },
      defaultWeight: 1,
      prepare: () => factorReady,
      influence: () => 1,
    };
    const sim = makeEngine({
      providers: { elevation: uniformElevation(500), fuel: uniformFuel(FBFM.GR2), moisture },
      factors: [factor],
    });

    expect(sim.readiness).toBe('loading');
    resolveMoisture();
    await Promise.resolve();
    expect(sim.readiness).toBe('loading');
    resolveFactor();
    await sim.ready;
    expect(sim.readiness).toBe('ready');
  });
});

describe('fuel catalog (FBFM40)', () => {
  it('covers the full LANDFIRE code range with sane values', () => {
    expect(FUEL_MODELS).toHaveLength(45); // 5 non-burnable + 40 S&B models
    for (const m of FUEL_MODELS) {
      expect(m.code).toBeGreaterThanOrEqual(91);
      expect(m.code).toBeLessThanOrEqual(204);
      expect(m.burnable).toBe(m.rosMPerMin > 0);
      if (m.burnable) expect(m.residenceMin).toBeGreaterThan(0);
    }
    // Spot-check S&B class assignments (RMRS-GTR-153 via NWCG guide).
    expect(FUEL_BY_CODE[FBFM.GR2]?.rosMPerMin).toBe(ROS_CLASS_M_PER_MIN.H);
    expect(FUEL_BY_CODE[FBFM.SH5]?.rosMPerMin).toBe(ROS_CLASS_M_PER_MIN.VH);
    expect(FUEL_BY_CODE[FBFM.TL3]?.rosMPerMin).toBe(ROS_CLASS_M_PER_MIN.VL);
    expect(FUEL_BY_CODE[FBFM.GR9]?.rosMPerMin).toBe(ROS_CLASS_M_PER_MIN.EX);
    expect(FUEL_BY_CODE[FBFM.NB8]?.burnable).toBe(false);
  });

  /** Tiny exact 4×4 grid (gridConfigFromBBox clamps rows to ≥48). */
  const tinyGrid = () =>
    new SimGrid({ rows: 4, cols: 4, cellSizeM: 60, bbox: bboxFromCenter(39.76, -121.6, 4 * 60), seed: 1 });

  it('applyFbfmRaster resamples by geography and sanitizes unknown codes', () => {
    const grid = tinyGrid();
    const { west, south, east, north } = grid.bbox;
    const dLng = (east - west) / 4;
    const dLat = (north - south) / 4;
    const exact = new Int16Array(16).fill(FBFM.GR2);
    exact[0] = -9999; // nodata
    exact[1] = 0; //     off-catalog
    exact[2] = FBFM.NB8;
    const unknown = applyFbfmRaster(grid, { data: exact, width: 4, height: 4, west, north, dLng, dLat });
    expect(unknown).toBe(2);
    expect(grid.fuel[0]).toBe(FBFM.NB9);
    expect(grid.fuel[1]).toBe(FBFM.NB9);
    expect(grid.fuel[2]).toBe(FBFM.NB8);
    expect(grid.fuel[3]).toBe(FBFM.GR2);
    expect(grid.fuel[15]).toBe(FBFM.GR2);
  });

  it('handles ArcGIS extent expansion: rows resolve by latitude, not index', () => {
    // Regression for the ±1.8 km bug: the server returns EXTRA latitude
    // coverage (fit-inside, degree-aspect preserved). Distinct code per
    // source row proves each cell samples by geography.
    const grid = tinyGrid();
    const { west, south, east, north } = grid.bbox;
    const dLng = (east - west) / 4;
    const dLat = (north - south) / 4;
    const rowCodes = [FBFM.GR1, FBFM.GR2, FBFM.GR4, FBFM.SH5, FBFM.TL3, FBFM.TL8];
    const data = new Int16Array(24);
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 4; c++) data[r * 4 + c] = rowCodes[r];
    }
    // Raster is one pixel taller on each side: north edge sits dLat ABOVE the bbox.
    const unknown = applyFbfmRaster(grid, { data, width: 4, height: 6, west, north: north + dLat, dLng, dLat });
    expect(unknown).toBe(0);
    for (let r = 0; r < 4; r++) {
      expect(grid.fuel[r * 4]).toBe(rowCodes[r + 1]); // grid row r ← source row r+1
    }
  });

  it('cells outside raster coverage become barren', () => {
    const grid = tinyGrid();
    const { west, south, east, north } = grid.bbox;
    const dLng = (east - west) / 4;
    const dLat = (north - south) / 4;
    // Raster covers only the top half of the bbox.
    const data = new Int16Array(8).fill(FBFM.GR2);
    const unknown = applyFbfmRaster(grid, { data, width: 4, height: 2, west, north, dLng, dLat });
    expect(unknown).toBe(8);
    expect(grid.fuel[0]).toBe(FBFM.GR2);
    expect(grid.fuel[15]).toBe(FBFM.NB9);
  });
});

describe('determinism', () => {
  it('same seed + same actions → identical outcome', () => {
    const mk = () => makeEngine({ seed: 7, env: { windSpeedMps: 8, windFromDeg: 250 } });
    const a = mk();
    const b = mk();
    const center = { row: (a.grid.rows / 2) | 0, col: (a.grid.cols / 2) | 0 };
    igniteBlock(a, center.row, center.col);
    igniteBlock(b, center.row, center.col);
    for (let t = 0; t < 50; t++) {
      a.step();
      b.step();
    }
    expect(a.stats()).toEqual(b.stats());
    expect(arraysEqual(a.grid.state, b.grid.state)).toBe(true);
  });

  it('different seeds → different synthetic fuel fallback', () => {
    const providers = () => ({ elevation: uniformElevation(), fuel: syntheticFuel, moisture: zeroMoisture });
    const a = makeEngine({ seed: 1, providers: providers() });
    const b = makeEngine({ seed: 2, providers: providers() });
    expect(arraysEqual(a.grid.fuel, b.grid.fuel)).toBe(false);
  });
});

describe('wind factor', () => {
  it('biases spread downwind (wind FROM west → fire moves east)', () => {
    const e = makeEngine({ providers: flatGrass(), env: { windSpeedMps: 12, windFromDeg: 270 } });
    const c = { row: SIZE >> 1, col: SIZE >> 1 };
    igniteBlock(e, c.row, c.col);
    for (let t = 0; t < 40; t++) e.step();
    expect(centroid(e).col).toBeGreaterThan(c.col + 2);
    // and roughly symmetric across rows
    expect(Math.abs(centroid(e).row - c.row)).toBeLessThan(4);
  });

  it('weight 0 behaves exactly like an absent factor', () => {
    const opts = {
      providers: flatGrass(),
      env: { windSpeedMps: 15, windFromDeg: 270 } as Partial<EnvironmentState>,
    };
    const zeroed = makeEngine({ ...opts, factorOverrides: { wind: { weight: 0 } } });
    const removed = makeEngine({
      ...opts,
      factors: defaultFactors().filter((f) => f.id !== 'wind'),
    });
    const c = { row: SIZE >> 1, col: SIZE >> 1 };
    igniteBlock(zeroed, c.row, c.col);
    igniteBlock(removed, c.row, c.col);
    for (let t = 0; t < 40; t++) {
      zeroed.step();
      removed.step();
    }
    expect(arraysEqual(zeroed.grid.state, removed.grid.state)).toBe(true);
  });
});

describe('slope factor', () => {
  it('biases spread uphill (ramp rising north → fire climbs north)', () => {
    const e = makeEngine({
      providers: { elevation: rampElevation(8, 'north'), fuel: uniformFuel(FBFM.GR2), moisture: zeroMoisture },
      env: { windSpeedMps: 0 },
    });
    const c = { row: SIZE >> 1, col: SIZE >> 1 };
    igniteBlock(e, c.row, c.col);
    for (let t = 0; t < 40; t++) e.step();
    // row 0 is north; uphill bias pulls the centroid to lower row indices.
    expect(centroid(e).row).toBeLessThan(c.row - 2);
  });
});

describe('moisture factor', () => {
  it('high humidity strictly shrinks the fire footprint', () => {
    const run = (rh: number) => {
      const e = makeEngine({ providers: flatGrass(), env: { relHumidityPct: rh } });
      igniteBlock(e, SIZE >> 1, SIZE >> 1);
      for (let t = 0; t < 40; t++) e.step();
      return footprint(e).length;
    };
    const dry = run(10);
    const humid = run(90);
    expect(dry).toBeGreaterThan(4);
    expect(humid).toBeLessThan(dry);
  });
});

describe('fuel gates', () => {
  it('unburnable cells (water) block spread and never ignite', () => {
    const waterWall: EngineOptions['providers'] = {
      elevation: uniformElevation(500),
      moisture: zeroMoisture,
      fuel: {
        id: 'fuel-water-wall',
        source: { name: 'test', mode: 'synthetic' },
        fill(grid) {
          grid.fuel.fill(FBFM.GR2);
          for (let r = 0; r < grid.rows; r++) {
            grid.fuel[r * grid.cols + 28] = FBFM.NB8;
            grid.fuel[r * grid.cols + 29] = FBFM.NB8;
          }
        },
      },
    };
    const e = makeEngine({ providers: waterWall, env: { windSpeedMps: 20, windFromDeg: 270 } });
    igniteBlock(e, SIZE >> 1, 10);
    for (let t = 0; t < 80; t++) e.step();

    for (let i = 0; i < e.grid.size; i++) {
      const col = e.grid.colOf(i);
      if (col >= 30) expect(e.grid.state[i]).toBe(CellState.Fuel); // fire never crossed
      if (e.grid.fuel[i] === FBFM.NB8) expect(e.grid.state[i]).toBe(CellState.Fuel);
    }
    expect(e.stats().burnedCount).toBeGreaterThan(0); // fire did burn west of the wall
  });

  it('ignite() refuses unburnable cells', () => {
    const e = makeEngine({
      providers: { elevation: uniformElevation(500), fuel: uniformFuel(FBFM.NB8), moisture: zeroMoisture },
    });
    expect(e.ignite(5, 5)).toBe(false);
    expect(e.stats().burningCount).toBe(0);
  });
});

describe('extensibility', () => {
  it('a custom registered factor reshapes spread (hard firebreak)', () => {
    const CUT = 30;
    const firebreak: SpreadFactor = {
      id: 'firebreak',
      label: 'Test firebreak',
      description: 'Blocks all spread east of a column.',
      source: { name: 'test', mode: 'manual' },
      defaultWeight: 1,
      influence(ctx, _from, to) {
        return ctx.grid.colOf(to) > CUT ? 0 : 1;
      },
    };
    const e = makeEngine({
      providers: flatGrass(),
      env: { windSpeedMps: 18, windFromDeg: 270 }, // strong wind pushing INTO the break
      factors: [...defaultFactors(), firebreak],
    });
    igniteBlock(e, SIZE >> 1, 20);
    for (let t = 0; t < 60; t++) e.step();

    let maxCol = 0;
    for (const i of footprint(e)) maxCol = Math.max(maxCol, e.grid.colOf(i));
    expect(maxCol).toBeLessThanOrEqual(CUT);
    expect(footprint(e).length).toBeGreaterThan(10);
  });

  it('rejects duplicate factor ids', () => {
    expect(() =>
      makeEngine({ factors: [...defaultFactors(), defaultFactors()[0]] }),
    ).toThrow(/already registered/);
  });
});

describe('lifecycle', () => {
  it('burning cells burn out; resetFires restores fuel but keeps terrain', () => {
    const e = makeEngine({ providers: flatGrass() });
    igniteBlock(e, 10, 10);
    for (let t = 0; t < 12; t++) e.step();
    expect(e.stats().burnedCount).toBeGreaterThan(0);

    const elevBefore = e.grid.elevation.slice();
    e.resetFires();
    expect(e.stats()).toMatchObject({ tick: 0, burningCount: 0, burnedCount: 0, footprintHa: 0 });
    expect(e.grid.state.every((s) => s === CellState.Fuel)).toBe(true);
    expect(arraysEqual(e.grid.elevation, elevBefore)).toBe(true);
  });
});

describe('ROS calibration', () => {
  /**
   * With every factor neutral (no wind, flat terrain, RH 0, uniform fuel)
   * the realized front speed must sit near the catalog reference ROS.
   * Leading edge runs ~1.3–1.8× ROS_ref (cumulative band attack + order
   * statistics over rows); mean radial growth tracks ROS_ref more tightly.
   */
  const frontSpeeds = (fuelCode: number, simMinutes: number) => {
    const cols = 96;
    const config = gridConfigFromBBox(bboxFromCenter(39.76, -121.6, cols * 60), 42, cols);
    const e = new SimulationEngine({
      grid: config,
      factors: defaultFactors(),
      environmentField: manualField({ windSpeedMps: 0, relHumidityPct: 0, airTempC: 25, windFromDeg: 0 }),
      providers: { elevation: uniformElevation(500), fuel: uniformFuel(fuelCode), moisture: zeroMoisture },
    });
    const igniteCol = 6;
    igniteBlock(e, config.rows >> 1, igniteCol);
    const ticks = Math.round(simMinutes / e.tuning.minutesPerTick);
    for (let t = 0; t < ticks; t++) e.step();
    let maxCol = 0;
    const cells = footprint(e);
    for (const i of cells) maxCol = Math.max(maxCol, e.grid.colOf(i));
    const cell = e.grid.cellSizeM;
    return {
      edge: ((maxCol - igniteCol - 1) * cell) / simMinutes,
      radius: Math.sqrt((cells.length * cell * cell) / Math.PI) / simMinutes,
    };
  };

  it('GR2 grass front moves near its S&B reference rate (11.7 m/min)', () => {
    const { edge, radius } = frontSpeeds(FBFM.GR2, 60);
    expect(edge).toBeGreaterThan(0.8 * ROS_CLASS_M_PER_MIN.H);
    expect(edge).toBeLessThan(2.2 * ROS_CLASS_M_PER_MIN.H);
    expect(radius).toBeGreaterThan(0.7 * ROS_CLASS_M_PER_MIN.H);
    expect(radius).toBeLessThan(1.7 * ROS_CLASS_M_PER_MIN.H);
  });

  it('fuel classes order front speeds (GR2 ≫ TL8, catalog ratio 2.8)', () => {
    const grass = frontSpeeds(FBFM.GR2, 60);
    const litter = frontSpeeds(FBFM.TL8, 120);
    expect(litter.radius).toBeGreaterThan(0);
    const ratio = grass.radius / litter.radius;
    expect(ratio).toBeGreaterThan(1.7);
    expect(ratio).toBeLessThan(4.2);
  });
});

describe('resolution invariance', () => {
  it('derives tick duration from cell size (62.5 m reference), override wins', () => {
    const bbox = bboxFromCenter(39.76, -121.6, 48 * 100);
    const config = gridConfigFromBBox(bbox, 42, 48); // 100 m cells
    const derived = new SimulationEngine({ grid: config, factors: defaultFactors(), environmentField: manualField(), providers: flatGrass() });
    expect(derived.grid.cellSizeM).toBeCloseTo(100, 6);
    expect(derived.tuning.minutesPerTick).toBeCloseTo(1.6, 6);

    const pinned = new SimulationEngine({
      grid: config,
      factors: defaultFactors(),
      tuning: { minutesPerTick: 1 },
      environmentField: manualField(),
      providers: flatGrass(),
    });
    expect(pinned.tuning.minutesPerTick).toBe(1);
  });

  it('burn window = traversal + residence; residence component is resolution-invariant', () => {
    const mk = (cellM: number) =>
      new SimulationEngine({
        grid: gridConfigFromBBox(bboxFromCenter(39.76, -121.6, 48 * cellM), 42, 48),
        factors: defaultFactors(),
        environmentField: manualField(),
        providers: flatGrass(),
      });
    const coarse = mk(100); // τ = 1.6 min
    const fine = mk(50); //   τ = 0.8 min
    for (const code of [FBFM.GR2, FBFM.SH5, FBFM.TL3, FBFM.TL7]) {
      const model = FUEL_BY_CODE[code]!;
      for (const e of [coarse, fine]) {
        const tau = e.tuning.minutesPerTick;
        const attackMin = e.burnTicksFor(code) * tau;
        // Subtracting the physical traversal term leaves the flaming
        // residence, which must match the catalog at every resolution
        // (up to tick quantization).
        const residence = attackMin - e.grid.cellSizeM / model.rosMPerMin;
        expect(Math.abs(residence - model.residenceMin)).toBeLessThanOrEqual(tau / 2 + 1e-9);
      }
    }
  });

  it('physical rate of spread is independent of grid resolution', () => {
    const bbox = bboxFromCenter(39.76, -121.6, 4800);
    const run = (cols: number) => {
      const config = gridConfigFromBBox(bbox, 42, cols);
      const e = new SimulationEngine({
        grid: config,
        factors: defaultFactors(),
        environmentField: manualField({ windSpeedMps: 10, windFromDeg: 270, relHumidityPct: 30, airTempC: 25 }),
        providers: { elevation: uniformElevation(500), fuel: uniformFuel(FBFM.GR2), moisture: zeroMoisture },
      });
      const igniteCol = Math.round(cols * 0.25);
      igniteBlock(e, config.rows >> 1, igniteCol);
      // Run both engines for the SAME simulated duration (not tick count).
      const simMinutes = 48;
      const ticks = Math.round(simMinutes / e.tuning.minutesPerTick);
      for (let t = 0; t < ticks; t++) e.step();
      // Eastward centroid displacement in METERS.
      const cells = footprint(e);
      let colSum = 0;
      for (const i of cells) colSum += e.grid.colOf(i);
      return (colSum / cells.length - igniteCol) * e.grid.cellSizeM;
    };

    const coarse = run(48); // 100 m cells, 30 ticks
    const fine = run(96); //  50 m cells, 60 ticks
    expect(coarse).toBeGreaterThan(200); // the fire actually ran downwind
    expect(fine).toBeGreaterThan(200);
    const rel = Math.abs(coarse - fine) / Math.max(coarse, fine);
    expect(rel).toBeLessThan(0.2);
  });
});
