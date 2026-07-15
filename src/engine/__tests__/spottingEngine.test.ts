import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../engine';
import { bboxFromCenter, gridConfigFromBBox } from '../grid';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../data/synthetic';
import { FBFM, ConstantEnvironmentField, DEFAULT_ENV } from '../types';
import type { SpreadFactor } from '../factors';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE } from '../spotting';

function engine(spottingEnabled: boolean, withEvt: boolean, evtCode = 9999, factors: SpreadFactor[] = [], targetCols = 8, fuelCode = FBFM.GR2, spreadScale = 1000): SimulationEngine {
  return new SimulationEngine({
    grid: gridConfigFromBBox(bboxFromCenter(39.76, -121.6, targetCols * 60), 73, targetCols),
    factors,
    environmentField: new ConstantEnvironmentField({ ...DEFAULT_ENV, windSpeedMps: 8, windFromDeg: 270 }),
    tuning: { spreadScale, maxSpreadProb: 1 },
    spottingEnabled,
    providers: {
      elevation: uniformElevation(500), fuel: uniformFuel(fuelCode), deadFuelMoisture: benchmarkDeadFuelMoisture,
      ...(withEvt ? { spottingEligibility: { id: 'evt-fixture', source: { name: 'LF2024 EVT fixture', mode: 'synthetic' as const }, fill(grid: SimulationEngine['grid']) { grid.evt.fill(evtCode); } } } : {}),
    },
  });
}
function fireState(sim: SimulationEngine): number[] { return [...sim.grid.state]; }

describe('spotting proposal integration', () => {
  it('preserves the pre-T6 sequential local stream when spotting is disabled or mandatory EVT is unavailable', () => {
    const disabled = engine(false, false);
    const unavailable = engine(true, false);
    expect(disabled.spottingStatus).toBe('unavailable');
    expect(unavailable.spottingStatus).toBe('unavailable');
    expect(disabled.ignite(4, 4)).toBe(true);
    expect(unavailable.ignite(4, 4)).toBe(true);
    disabled.step(); unavailable.step();
    // Fixed legacy scenario: all eight local neighbors ignite on the first max-p step.
    expect([...disabled.burningCells].sort((a, b) => a - b)).toEqual([27, 28, 29, 35, 36, 37, 43, 44, 45]);
    expect(fireState(unavailable)).toEqual(fireState(disabled));
    expect(unavailable.grid.ignitionAttribution).toEqual(disabled.grid.ignitionAttribution);
  });

  it('keeps a seeded, non-saturated pre-T6 local replay unchanged while spotting is inert', () => {
    const disabled = engine(false, false, 9999, [], 8, FBFM.GR2, 100);
    const unavailable = engine(true, false, 9999, [], 8, FBFM.GR2, 100);
    disabled.ignite(4, 4); unavailable.ignite(4, 4);
    disabled.step(); unavailable.step();
    disabled.step(); unavailable.step();
    expect([...disabled.burningCells].slice(0, 7)).toEqual([36, 28, 29, 37, 45, 22, 30]);
    expect([...unavailable.grid.state]).toEqual([...disabled.grid.state]);
    expect([...unavailable.grid.ignitionTick]).toEqual([...disabled.grid.ignitionTick]);
  });

  it('uses a true eligible EVT source, records calibrated provenance, and keeps no same-tick cascade', async () => {
    const sim = engine(true, true, 7035);
    await sim.ready;
    expect(sim.spottingStatus).toBe('ready');
    expect(sim.ignite(4, 4)).toBe(true);
    sim.step();
    const events = sim.emberEvents.entries();
    expect(events.length).toBeGreaterThan(0);
    expect(events.some((event) => event.provenance === 'GROUP-LEVEL ELIGIBILITY' && event.evtCode === 7035)).toBe(true);
    expect(events.some((event) => event.albiniModel === 'short-grass' && event.albiniMapping === FBFM40_ALBINI_APPROXIMATION_DISCLOSURE)).toBe(true);
    const ignited = [...sim.grid.ignitionTick].filter((tick) => tick === 0).length;
    expect(ignited).toBe(sim.stats().ignitedThisTick + 1);
    // New ignition cells belong to the next frontier; only the original source made events this tick.
    expect(new Set(events.map((event) => event.sourceCell))).toEqual(new Set([36]));
  });

  it('uses a sibling landing gate at the target without treating intervening terrain as a barrier', async () => {
    const landingGate: SpreadFactor = {
      id: 'landing-road', label: 'Landing road', description: 'Blocks one landing cell only', source: { name: 'test', mode: 'manual' }, defaultWeight: 1,
      influence: () => 1,
      landingInfluence: (ctx, _from, to) => ctx.grid.colOf(to) > 4 ? 0 : 1,
    };
    const sim = engine(true, true, 7035, [landingGate], 40, FBFM.GR8);
    await sim.ready;
    expect(sim.ignite(20, 20)).toBe(true);
    sim.step();
    expect(sim.emberEvents.entries().some((event) => event.reason === 'landing-gate-rejected')).toBe(true);
  });
});
