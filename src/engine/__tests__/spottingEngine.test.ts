import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../engine';
import { bboxFromCenter, gridConfigFromBBox } from '../grid';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../data/synthetic';
import { FBFM, ConstantEnvironmentField, DEFAULT_ENV } from '../types';

function engine(spottingEnabled: boolean, withEvt: boolean): SimulationEngine {
  return new SimulationEngine({
    grid: gridConfigFromBBox(bboxFromCenter(39.76, -121.6, 480), 73, 8),
    factors: [],
    environmentField: new ConstantEnvironmentField({ ...DEFAULT_ENV, windSpeedMps: 8, windFromDeg: 270 }),
    tuning: { spreadScale: 1000, maxSpreadProb: 1 },
    spottingEnabled,
    providers: {
      elevation: uniformElevation(500),
      fuel: uniformFuel(FBFM.GR2),
      deadFuelMoisture: benchmarkDeadFuelMoisture,
      ...(withEvt ? {
        spottingEligibility: {
          id: 'evt-fixture', source: { name: 'LF2024 EVT uncalibrated test fixture', mode: 'synthetic' as const },
          fill(grid: SimulationEngine['grid']) { grid.evt.fill(9999); },
        },
      } : {}),
    },
  });
}

function fireState(sim: SimulationEngine): number[] { return [...sim.grid.state]; }

describe('spotting proposal integration', () => {
  it('preserves local spread exactly when spotting is disabled or mandatory EVT is unavailable', () => {
    const disabled = engine(false, false);
    const unavailable = engine(true, false);
    expect(disabled.spottingStatus).toBe('unavailable');
    expect(unavailable.spottingStatus).toBe('unavailable');
    expect(disabled.ignite(4, 4)).toBe(true);
    expect(unavailable.ignite(4, 4)).toBe(true);
    disabled.step();
    unavailable.step();
    expect(fireState(unavailable)).toEqual(fireState(disabled));
  });

  it('keeps the first local frontier frozen until the next tick and records a ready eligibility provider', async () => {
    const sim = engine(true, true);
    await sim.ready;
    expect(sim.spottingStatus).toBe('ready');
    expect(sim.ignite(4, 4)).toBe(true);
    const first = sim.step();
    expect(first.ignitedThisTick).toBe(8);
    expect(sim.burningCells).toHaveLength(9);
  });
});
