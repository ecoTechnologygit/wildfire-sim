import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimulationEngine } from '../../engine/engine';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM } from '../../engine/types';
import { FireRasterLayer } from '../fireLayer';

/**
 * T17 (continuation): renderer-efficiency acceptance criterion — per-tick
 * texture upload volume scales with CHANGED cells, not with frontier size.
 * Uses a real engine+grid (so paintCell reads real typed-array fields) but
 * overrides the `ignitedCells`/`retiredCells`/`burningCells` getters with
 * instance properties (own properties shadow the prototype accessors) so
 * the fixture can hold a large, stable "smoldering front" independent of
 * real spread-probability dynamics — this test is scoped to the RENDERER's
 * upload accounting, not to engine spread behavior.
 */

function engine(rows: number, cols: number): SimulationEngine {
  return new SimulationEngine({
    grid: { rows, cols, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 1, north: 1 } },
    providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
    factors: [],
    environmentField: new ConstantEnvironmentField(DEFAULT_ENV),
  });
}

function createFakeGl() {
  const calls = {
    texImage2D: vi.fn(),
    texSubImage2D: vi.fn(),
    pixelStorei: vi.fn(),
    createTexture: vi.fn(() => ({ id: 'tex' })),
    createBuffer: vi.fn(() => ({ id: 'buf' })),
    deleteTexture: vi.fn(),
    deleteBuffer: vi.fn(),
    bindTexture: vi.fn(),
    bindBuffer: vi.fn(),
    texParameteri: vi.fn(),
  };
  const gl = {
    ...calls,
    TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, NEAREST: 4, CLAMP_TO_EDGE: 5,
    TEXTURE_MIN_FILTER: 6, TEXTURE_MAG_FILTER: 7, TEXTURE_WRAP_S: 8, TEXTURE_WRAP_T: 9,
    UNPACK_ALIGNMENT: 10, UNPACK_ROW_LENGTH: 11, UNPACK_SKIP_ROWS: 12,
    RG32I: 13, RG_INTEGER: 14, INT: 15,
  };
  return { gl, ...calls };
}

function stubScheduling() {
  const scheduled: FrameRequestCallback[] = [];
  vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    scheduled.push(callback);
    return scheduled.length;
  }));
  vi.stubGlobal('window', { setTimeout: vi.fn() });
  return scheduled;
}

afterEach(() => vi.unstubAllGlobals());

describe('uploaded-texel accounting scales with changed cells, not frontier size', () => {
  it('a quiet tick on a large burning front uploads zero texels; a 2-cell change uploads only the touched row-band', () => {
    const rows = 6;
    const cols = 40;
    const sim = engine(rows, cols);
    const { gl } = createFakeGl();
    const scheduled = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);

    // A wide "smoldering front": rows 1-3 (3 * 40 = 120 cells) all already burning.
    const frontier: number[] = [];
    for (let r = 1; r <= 3; r++) {
      for (let c = 0; c < cols; c++) {
        const i = sim.grid.idx(r, c);
        sim.grid.state[i] = CellState.Burning;
        sim.grid.ignitionTick[i] = 0;
        frontier.push(i);
      }
    }
    let ignited: number[] = [];
    let retired: number[] = [];
    Object.defineProperty(sim, 'ignitedCells', { get: () => ignited, configurable: true });
    Object.defineProperty(sim, 'retiredCells', { get: () => retired, configurable: true });
    Object.defineProperty(sim, 'burningCells', { get: () => frontier, configurable: true });

    layer.setGrid(sim.grid); // baseline full upload — not part of the measured delta
    scheduled[0](0);
    const baseline = layer.stats.texelsUploaded;
    expect(layer.stats.fullUploads).toBe(1);

    // Quiet tick: frontier unchanged (120 cells), nothing ignites or retires.
    layer.tickUpdate();
    scheduled.at(-1)!(16);
    expect(layer.stats.texelsUploaded).toBe(baseline); // zero-upload animate-only tick
    expect(layer.stats.bandUploads).toBe(0);

    // Exactly 2 cells change this tick, both in row 2 (mid-front): one new
    // ignition, one retirement. Frontier (120 cells, 3 rows) stays far larger
    // than the change (2 cells, 1 row).
    const newIgnite = sim.grid.idx(2, 39);
    sim.grid.state[newIgnite] = CellState.Burning;
    sim.grid.ignitionTick[newIgnite] = 1;
    ignited = [newIgnite];
    const retiredCell = sim.grid.idx(2, 0);
    sim.grid.state[retiredCell] = CellState.Burned;
    retired = [retiredCell];

    layer.tickUpdate();
    scheduled.at(-1)!(32);

    const delta = layer.stats.texelsUploaded - baseline;
    expect(layer.stats.bandUploads).toBe(1);
    expect(layer.stats.bandRows).toBe(1); // both changes land in row 2 — single-row band
    expect(delta).toBe(cols); // one row's worth of texels (40), independent of the 120-cell frontier
    expect(delta).toBeLessThan(frontier.length); // the actual "scales with changes, not frontier" proof
  });

  it('non-base display modes are unaffected: RGBA CPU compositing still uploads via the pixel buffer', () => {
    const sim = engine(3, 3);
    const { gl, texImage2D } = createFakeGl();
    const scheduled = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'fuel', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    layer.setGrid(sim.grid);
    scheduled[0](0);
    const payload = texImage2D.mock.calls[0][8];
    expect(payload).toBeInstanceOf(Uint8Array); // fuel mode: RGBA bytes, not RG32I texels
    expect(layer.stats.texelsUploaded).toBe(9);
  });
});
