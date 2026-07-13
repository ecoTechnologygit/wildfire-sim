import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimulationEngine } from '../../engine/engine';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { ConstantEnvironmentField, DEFAULT_ENV, FBFM } from '../../engine/types';
import { FireRasterLayer } from '../fireLayer';

function engine(): SimulationEngine {
  return new SimulationEngine({
    grid: { rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 1, north: 1 } },
    providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
    factors: [],
    environmentField: new ConstantEnvironmentField(DEFAULT_ENV),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('FireRasterLayer allocation-free paint and upload path', () => {
  it('reuses its scheduled callback, front storage, and full texture buffer for dirty bands', () => {
    const scheduled: FrameRequestCallback[] = [];
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      scheduled.push(callback);
      return scheduled.length;
    }));

    const texImage2D = vi.fn();
    const texSubImage2D = vi.fn();
    const pixelStorei = vi.fn();
    const gl = {
      TEXTURE_2D: 1,
      UNPACK_ALIGNMENT: 2,
      UNPACK_ROW_LENGTH: 3,
      UNPACK_SKIP_ROWS: 4,
      TEXTURE_MIN_FILTER: 5,
      TEXTURE_MAG_FILTER: 6,
      TEXTURE_WRAP_S: 7,
      TEXTURE_WRAP_T: 8,
      NEAREST: 9,
      CLAMP_TO_EDGE: 10,
      RGBA: 11,
      UNSIGNED_BYTE: 12,
      createTexture: () => ({}),
      createBuffer: () => ({}),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      texImage2D,
      texSubImage2D,
      pixelStorei,
    };
    const sim = engine();
    const triggerRepaint = vi.fn();
    let moistureClass = '1h' as '1h' | '10h' | '100h';
    const layer = new FireRasterLayer(() => sim, () => 'moisture', () => null, () => moistureClass);
    layer.onAdd({ triggerRepaint } as never, gl as never);
    layer.setGrid(sim.grid);

    expect(scheduled).toHaveLength(1);
    const stableCallback = scheduled[0];
    stableCallback(0);
    const persistentPixels = texImage2D.mock.calls[0][8];

    expect(sim.ignite(1, 0)).toBe(true);
    layer.tickUpdate();
    expect(scheduled).toHaveLength(2);
    expect(scheduled[1]).toBe(stableCallback);
    scheduled[1](16);

    expect(texSubImage2D).toHaveBeenCalledOnce();
    expect(texSubImage2D.mock.calls[0].slice(2, 6)).toEqual([0, 1, 2, 1]);
    expect(texSubImage2D.mock.calls[0][8]).toBe(persistentPixels);
    expect(pixelStorei.mock.calls).toContainEqual([gl.UNPACK_ROW_LENGTH, 2]);
    expect(pixelStorei.mock.calls).toContainEqual([gl.UNPACK_SKIP_ROWS, 1]);
    expect(pixelStorei.mock.calls.slice(-2)).toEqual([
      [gl.UNPACK_SKIP_ROWS, 0],
      [gl.UNPACK_ROW_LENGTH, 0],
    ]);
    expect(layer.stats).toMatchObject({ fullUploads: 1, bandUploads: 1, bandRows: 1, cpuTickPaints: 1 });
    for (const selected of ['10h', '100h', '1h'] as const) {
      moistureClass = selected;
      layer.invalidate();
      expect(scheduled).toHaveLength(layer.stats.fullUploads + layer.stats.bandUploads + 1);
      scheduled.at(-1)!(32);
      expect(layer.stats.fullUploads).toBe(selected === '10h' ? 2 : selected === '100h' ? 3 : 4);
    }
    const beforeGridReplacement = layer.stats.fullUploads;
    layer.setGrid(sim.grid);
    scheduled.at(-1)!(48);
    expect(layer.stats.fullUploads).toBe(beforeGridReplacement + 1);
    expect(layer.stats.bandUploads).toBe(1);
  });
});
