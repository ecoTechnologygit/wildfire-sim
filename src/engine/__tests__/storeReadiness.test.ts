import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { getEngine as GetEngine, useSimStore as UseSimStore } from '../../state/store';
import type { simEvents as SimEvents } from '../../state/events';
import type { FireRasterLayer as FireRasterLayerClass } from '../../ui/fireLayer';

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
  status?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void;
}

function deferred(): Deferred {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  return { promise, resolve, reject };
}

const controls = vi.hoisted(() => ({
  elevation: [] as Deferred[],
  fuel: [] as Deferred[],
  moistureFactoryCalls: 0,
  moisturePolicies: [] as ('verified' | 'degraded')[],
  evtFactoryCalls: 0,
}));

const TEST_VIEW_BBOX = { west: -121.61, south: 39.75, east: -121.60, north: 39.7501 };

vi.mock('../data/usgs3dep', () => ({
  usgs3depElevation: (onStatus?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void) => ({
    id: 'elevation-test',
    source: { name: 'USGS test', mode: 'live' },
    fill(grid: { elevation: Float32Array }) {
      const control = controls.elevation.shift();
      onStatus?.({ mode: 'loading', detail: 'loading elevation' });
      if (control) control.status = onStatus;
      if (!control) {
        grid.elevation.fill(500);
        onStatus?.({ mode: 'ready', detail: '100% coverage' });
        return;
      }
      return control.promise.then(
        () => {
          grid.elevation.fill(600);
          onStatus?.({ mode: 'ready', detail: '100% coverage' });
        },
        (error) => {
          onStatus?.({ mode: 'error', detail: error.message });
          throw error;
        },
      );
    },
  }),
}));

vi.mock('../data/landfire', () => ({
  landfireFuel: (onStatus?: (status: { mode: 'loading' | 'live'; detail: string }) => void) => ({
    id: 'fuel-test',
    source: { name: 'fuel test', mode: 'synthetic' },
    fill(grid: { fuel: Uint8Array }) {
      const control = controls.fuel.shift();
      onStatus?.({ mode: 'loading', detail: 'loading fuel' });
      const finish = () => {
        grid.fuel.fill(102);
        onStatus?.({ mode: 'live', detail: 'fuel settled' });
      };
      if (!control) {
        finish();
        return;
      }
      return control.promise.then(finish);
    },
  }),
}));

vi.mock('../data/liveDeadFuelMoisture', () => ({
  liveDeadFuelMoisture: (options?: { livePolicy?: 'verified' | 'degraded'; onStatus?: (status: unknown) => void }) => {
    controls.moistureFactoryCalls++;
    controls.moisturePolicies.push(options?.livePolicy ?? 'verified');
    return {
      id: 'moisture-test',
      source: { name: 'mocked production live moisture', mode: 'live' },
      fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) {
        grid.deadFuelMoisture1hPct.fill(6);
        grid.deadFuelMoisture10hPct.fill(7);
        grid.deadFuelMoisture100hPct.fill(8);
        options?.onStatus?.({ mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'test', coveragePct: 100 });
      },
    };
  },
}));

vi.mock('../data/landfireEvt', () => ({
  landfireEvt: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => {
    controls.evtFactoryCalls++;
    return {
      id: 'evt-test',
      source: { name: 'EVT test', mode: 'synthetic' },
      fill(grid: { evt: Int16Array }) {
        grid.evt.fill(-9999);
        onStatus?.({ mode: 'ready', detail: '100% uncalibrated test coverage', eligibleCells: 0, uncalibratedCells: 0 });
      },
    };
  },
}));

let getEngine: typeof GetEngine;
let useSimStore: typeof UseSimStore;
let simEvents: typeof SimEvents;
let FireRasterLayer: typeof FireRasterLayerClass;

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(async () => {
  // Store tests use different provider mocks in the same Vitest worker. A
  // static import would retain the prior singleton and its live requests.
  const previousStore = await import('../../state/store');
  previousStore.useSimStore.getState().pause();
  previousStore.getEngine().dispose();
  vi.resetModules();
  ({ getEngine, useSimStore } = await import('../../state/store'));
  ({ simEvents } = await import('../../state/events'));
  ({ FireRasterLayer } = await import('../../ui/fireLayer'));
  controls.elevation.length = 0;
  controls.fuel.length = 0;
  useSimStore.getState().pause();
  if (useSimStore.getState().moistureLivePolicy !== 'verified') useSimStore.getState().setMoistureLivePolicy('verified');
  useSimStore.getState().setViewBbox(TEST_VIEW_BBOX);
  useSimStore.getState().retryElevation();
  await getEngine().ready;
  await settle();
  useSimStore.getState().setDisplayMode('base');
});

afterEach(() => {
  useSimStore.getState().pause();
  getEngine().dispose();
  vi.unstubAllGlobals();
});

describe('generation-scoped all-provider readiness', () => {
  it('wires every production store generation through live moisture and EVT eligibility providers', () => {
    expect(controls.moistureFactoryCalls).toBeGreaterThan(0);
    expect(controls.evtFactoryCalls).toBeGreaterThan(0);
    expect(getEngine().grid.deadFuelMoisture1hPct[0]).toBe(6);
    expect(getEngine().grid.deadFuelMoisture10hPct[0]).toBe(7);
    expect(getEngine().grid.deadFuelMoisture100hPct[0]).toBe(8);
  });
  it('rebuilds only after an explicit degraded-live policy selection and passes that policy to production moisture', async () => {
    const initialEngine = getEngine();
    const initialCalls = controls.moisturePolicies.length;
    useSimStore.getState().setMoistureLivePolicy('degraded');
    await getEngine().ready;
    await settle();
    expect(getEngine()).not.toBe(initialEngine);
    expect(useSimStore.getState().moistureLivePolicy).toBe('degraded');
    expect(controls.moisturePolicies).toHaveLength(initialCalls + 1);
    expect(controls.moisturePolicies.at(-1)).toBe('degraded');

    useSimStore.getState().setMoistureLivePolicy('degraded');
    expect(controls.moisturePolicies).toHaveLength(initialCalls + 1);
  });
  it('replaces the grid immediately, preserves requested elevation, and guards every simulation action until all settle', async () => {
    expect(useSimStore.getState().engineStatus).toBe('ready');
    useSimStore.getState().setDisplayMode('elevation');
    const oldGrid = getEngine().grid;
    const elevation = deferred();
    const fuel = deferred();
    controls.elevation.push(elevation);
    controls.fuel.push(fuel);
    useSimStore.getState().setViewBbox({ west: -122, south: 39, east: -121.8, north: 39.2 });
    useSimStore.getState().captureViewArea();

    const replacement = getEngine();
    expect(replacement.grid).not.toBe(oldGrid);
    expect(useSimStore.getState()).toMatchObject({ engineStatus: 'loading', displayMode: 'elevation', elevationScale: null });
    const initialStats = replacement.stats();
    useSimStore.getState().play();
    useSimStore.getState().toggleRun();
    useSimStore.getState().stepOnce();
    useSimStore.getState().igniteAtLngLat(-121.9, 39.1);
    replacement.step();
    replacement.ignite(1, 1);
    expect(useSimStore.getState().running).toBe(false);
    expect(replacement.stats()).toEqual(initialStats);

    elevation.resolve();
    await settle();
    expect(useSimStore.getState().engineStatus).toBe('loading');
    fuel.resolve();
    await replacement.ready;
    await settle();
    expect(useSimStore.getState().engineStatus).toBe('ready');
    expect(useSimStore.getState().displayMode).toBe('elevation');
    expect(useSimStore.getState().elevationScale?.minM).toBe(600);
    const modelElevation = replacement.grid.elevation.slice();
    const modelState = replacement.grid.state.slice();
    useSimStore.getState().setDisplayMode('base');
    useSimStore.getState().setDisplayMode('fuel');
    useSimStore.getState().setDisplayMode('elevation');
    useSimStore.getState().resetFires();
    expect(useSimStore.getState().displayMode).toBe('elevation');
    expect(replacement.grid.elevation).toEqual(modelElevation);
    expect(replacement.grid.state).toEqual(modelState);
  });

  it('preserves a previously selected elevation mode across an isolated loading-to-error transition', async () => {
    useSimStore.getState().setDisplayMode('elevation');
    const failed = deferred();
    controls.elevation.push(failed);
    useSimStore.getState().captureViewArea();
    expect(useSimStore.getState()).toMatchObject({
      engineStatus: 'loading',
      displayMode: 'elevation',
      elevationScale: null,
    });
    failed.reject(new Error('selected elevation failed'));
    await getEngine().ready.catch(() => undefined);
    await settle();
    expect(useSimStore.getState()).toMatchObject({
      engineStatus: 'error',
      displayMode: 'elevation',
      elevationScale: null,
    });
  });

  it('fails closed with concrete retry and ignores stale generation callbacks', async () => {
    const stale = deferred();
    controls.elevation.push(stale);
    useSimStore.getState().captureViewArea();
    const staleEngine = getEngine();

    useSimStore.getState().captureViewArea();
    const current = getEngine();
    expect(current).not.toBe(staleEngine);
    await settle();
    expect(useSimStore.getState().engineStatus).toBe('ready');
    stale.reject(new Error('stale failure'));
    await staleEngine.ready.catch(() => undefined);
    await settle();
    expect(useSimStore.getState().engineStatus).toBe('ready');
    expect(useSimStore.getState().engineDetail).not.toContain('stale failure');

    const staleSuccess = deferred();
    controls.elevation.push(staleSuccess);
    useSimStore.getState().captureViewArea();
    const successEngine = getEngine();
    useSimStore.getState().captureViewArea();
    await getEngine().ready;
    await settle();
    staleSuccess.status?.({ mode: 'loading', detail: 'late stale status' });
    staleSuccess.resolve();
    await successEngine.ready;
    await settle();
    expect(useSimStore.getState().engineStatus).toBe('ready');
    expect(useSimStore.getState().elevationData.detail).not.toContain('stale');

    const failed = deferred();
    controls.elevation.push(failed);
    useSimStore.getState().captureViewArea();
    failed.reject(new Error('3DEP unavailable for bbox'));
    await getEngine().ready.catch(() => undefined);
    await settle();
    expect(useSimStore.getState()).toMatchObject({ engineStatus: 'error', running: false, elevationScale: null });
    expect(useSimStore.getState().engineDetail).toContain('3DEP unavailable for bbox');
    useSimStore.getState().retryElevation();
    await settle();
    expect(useSimStore.getState().engineStatus).toBe('ready');
  });

  it('prevents an already queued timer callback from stepping after replacement fails', async () => {
    const queued: { callback: (() => void) | null } = { callback: null };
    vi.stubGlobal('window', {
      setInterval: vi.fn((callback: () => void) => {
        queued.callback = callback;
        return 41;
      }),
      clearInterval: vi.fn(),
    });
    const previous = getEngine();
    const step = vi.spyOn(previous, 'step');
    useSimStore.getState().play();
    expect(useSimStore.getState().running).toBe(true);
    expect(queued.callback).not.toBeNull();

    const failed = deferred();
    controls.elevation.push(failed);
    useSimStore.getState().captureViewArea();
    failed.reject(new Error('replacement error'));
    await getEngine().ready.catch(() => undefined);
    await settle();
    expect(useSimStore.getState()).toMatchObject({ engineStatus: 'error', running: false });
    queued.callback?.();
    expect(step).not.toHaveBeenCalled();
  });

  it('replays through one store-to-render full repaint and GPU upload', async () => {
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
      pixelStorei: vi.fn(),
    };
    const layer = new FireRasterLayer(() => getEngine(), () => 'moisture', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    layer.setGrid(getEngine().grid);
    scheduled.shift()!(0);
    expect(layer.stats.fullUploads).toBe(1);
    const invalidate = vi.spyOn(layer, 'invalidate');
    const offGrid = simEvents.on('grid', () => layer.setGrid(getEngine().grid));
    const offInvalidate = simEvents.on('invalidate', () => layer.invalidate());
    try {
      useSimStore.getState().replayMoistureSnapshot('m2-test-replay');
      await getEngine().ready;
      await settle();
      expect(invalidate).toHaveBeenCalledOnce();
      expect(scheduled).toHaveLength(1);
      scheduled[0](16);
      expect(layer.stats.fullUploads).toBe(2);
      expect(texImage2D).toHaveBeenCalledOnce();
      expect(texSubImage2D).toHaveBeenCalledOnce();
    } finally {
      offGrid();
      offInvalidate();
    }
  });

  it('does not allow elevation to be newly selected while blocked', async () => {
    useSimStore.getState().setDisplayMode('base');
    const loading = deferred();
    controls.elevation.push(loading);
    useSimStore.getState().captureViewArea();
    useSimStore.getState().setDisplayMode('elevation');
    expect(useSimStore.getState().displayMode).toBe('base');
    loading.reject(new Error('no coverage'));
    await getEngine().ready.catch(() => undefined);
    useSimStore.getState().setDisplayMode('elevation');
    expect(useSimStore.getState().displayMode).toBe('base');
  });
});
