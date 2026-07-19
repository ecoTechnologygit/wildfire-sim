import { afterEach, describe, expect, it, vi } from 'vitest';
import maplibregl from 'maplibre-gl';
import { SimulationEngine } from '../../engine/engine';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM, type BBox } from '../../engine/types';
import { computeDataTexelColor, decodeFireTexel, FireRasterLayer, projectFireQuad, type FireTexelFields } from '../fireLayer';

/**
 * T18: behavioral coverage for the fire layer's T17-invariant surface —
 * projection/geo mapping, reset/invalidation, burning→burned lifecycle,
 * hidden-tab scheduling, and WebGL resource cleanup. Extends the fake-GL
 * harness pattern established in fireLayer.test.ts (same document/RAF
 * stubs, mocked GL fns, layer.stats).
 *
 * T17 continuation note: 'base' mode (used throughout this file) now
 * uploads per-cell DATA texels (RG32I: ignitionTick + packed state/
 * attribution/crown), not CPU-composited RGBA — the fragment shader
 * computes the burning/burned color itself. Every test below that reads an
 * uploaded payload now DECODES it and cross-checks the result against the
 * REAL engine/grid state at that index (never a hardcoded literal, never a
 * GL-call-shape assumption) — preserving each test's name, scenario, and
 * invariant while adapting the mechanism to the new texel format. Color-
 * level (RGBA) parity between the CPU ramp and the shader algorithm is
 * proven once, exhaustively, in fireTexel.test.ts; this file stays focused
 * on lifecycle/orientation/scheduling behavior.
 */

const DEG2RAD = Math.PI / 180;

function engine(rows = 2, cols = 2, bbox: BBox = { west: 0, south: 0, east: 1, north: 1 }): SimulationEngine {
  return new SimulationEngine({
    grid: { rows, cols, cellSizeM: 30, seed: 1, bbox },
    providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
    factors: [],
    environmentField: new ConstantEnvironmentField(DEFAULT_ENV),
  });
}

/** Decodes the texel at cell `index` from an uploaded RG32I payload (2 int32 components/cell). */
function decodeTexelAt(payload: Int32Array, index: number): FireTexelFields {
  return decodeFireTexel(payload[index * 2], payload[index * 2 + 1]);
}

/** The live, ground-truth fields a correctly-painted texel at `index` must decode to. */
function expectedFields(sim: SimulationEngine, index: number): FireTexelFields {
  const grid = sim.grid;
  return {
    state: grid.state[index] as CellState,
    ignitionTick: grid.ignitionTick[index],
    attribution: grid.ignitionAttribution[index],
    crown: grid.crownClassification[index],
  };
}

/** Fake GL context covering both the upload path (flush) and the program path (render/onRemove). */
function createFakeGl() {
  let uniformLocationId = 0;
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
    bufferData: vi.fn(),
    createShader: vi.fn(() => ({ id: 'shader' })),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    createProgram: vi.fn(() => ({ id: `program-${uniformLocationId++}` })),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ''),
    getShaderInfoLog: vi.fn(() => ''),
    deleteShader: vi.fn(),
    deleteProgram: vi.fn(),
    getAttribLocation: vi.fn(() => 0),
    getUniformLocation: vi.fn((_program: unknown, name: string) => ({ name })),
    useProgram: vi.fn(),
    uniformMatrix4fv: vi.fn(),
    uniform4f: vi.fn(),
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    uniform2i: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    activeTexture: vi.fn(),
    disable: vi.fn(),
    enable: vi.fn(),
    blendFuncSeparate: vi.fn(),
    drawArrays: vi.fn(),
  };
  const gl = {
    ...calls,
    TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, NEAREST: 4, CLAMP_TO_EDGE: 5,
    TEXTURE_MIN_FILTER: 6, TEXTURE_MAG_FILTER: 7, TEXTURE_WRAP_S: 8, TEXTURE_WRAP_T: 9,
    UNPACK_ALIGNMENT: 10, UNPACK_ROW_LENGTH: 11, UNPACK_SKIP_ROWS: 12,
    ARRAY_BUFFER: 13, STATIC_DRAW: 14, FLOAT: 15, TEXTURE0: 16,
    DEPTH_TEST: 17, BLEND: 18, SRC_ALPHA: 19, ONE_MINUS_SRC_ALPHA: 20, ONE: 21,
    TRIANGLE_STRIP: 22, VERTEX_SHADER: 23, FRAGMENT_SHADER: 24, LINK_STATUS: 25,
    RG32I: 26, RG_INTEGER: 27, INT: 28,
  };
  return { gl, ...calls };
}

/** Fake document/RAF/setTimeout harness — mirrors fireLayer.test.ts's stubGlobal pattern. */
function stubScheduling() {
  const scheduled: FrameRequestCallback[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const visibilityHandlers: (() => void)[] = [];
  const addEventListener = vi.fn((_event: string, cb: () => void) => visibilityHandlers.push(cb));
  const removeEventListener = vi.fn();
  const documentRef = { hidden: false, addEventListener, removeEventListener };
  vi.stubGlobal('document', documentRef);
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    scheduled.push(callback);
    return scheduled.length;
  }));
  vi.stubGlobal('window', {
    setTimeout: vi.fn((fn: () => void, ms: number) => {
      timers.push({ fn, ms });
      return timers.length;
    }),
  });
  return { scheduled, timers, visibilityHandlers, addEventListener, removeEventListener, documentRef };
}

const RENDER_OPTIONS = {
  shaderData: { variantName: 'default', vertexShaderPrelude: '', define: '' },
  defaultProjectionData: {
    mainMatrix: new Float32Array(16),
    fallbackMatrix: new Float32Array(16),
    tileMercatorCoords: [0, 0, 1, 1] as [number, number, number, number],
    clippingPlane: [0, 0, 0, 0] as [number, number, number, number],
    projectionTransition: 0,
  },
} as unknown as maplibregl.CustomRenderMethodInput;

afterEach(() => vi.unstubAllGlobals());

describe('projectFireQuad (pure projection)', () => {
  const bbox: BBox = { west: -10, south: 5, east: 20, north: 35 };

  it('maps bbox corners to maplibre MercatorCoordinate values in NW/NE/SW/SE TRIANGLE_STRIP order', () => {
    const nw = maplibregl.MercatorCoordinate.fromLngLat({ lng: bbox.west, lat: bbox.north });
    const se = maplibregl.MercatorCoordinate.fromLngLat({ lng: bbox.east, lat: bbox.south });
    const result = projectFireQuad(bbox);
    expect([...result.quad]).toEqual([nw.x, nw.y, se.x, nw.y, nw.x, se.y, se.x, se.y]);
    expect(result.mercWest).toBe(nw.x);
    expect(result.mercEast).toBe(se.x);
  });

  it('converts latNorth/latSouth to radians from the bbox north/south edges', () => {
    const result = projectFireQuad(bbox);
    expect(result.latNorth).toBeCloseTo(bbox.north * DEG2RAD, 12);
    expect(result.latSouth).toBeCloseTo(bbox.south * DEG2RAD, 12);
  });

  it('fails a north/south inversion regression: latNorth/latSouth must not be swapped', () => {
    const result = projectFireQuad(bbox);
    // The misplaced-raster regression this card exists to catch: if north/south
    // were swapped, latNorth would equal the SOUTH edge in radians instead.
    expect(result.latNorth).not.toBeCloseTo(bbox.south * DEG2RAD, 6);
    expect(result.latSouth).not.toBeCloseTo(bbox.north * DEG2RAD, 6);
    expect(result.latNorth).toBeGreaterThan(result.latSouth);
    // Web-mercator y increases southward, so the NW corner (north) must have a
    // smaller y than the SE corner (south) — a swap would invert this too.
    expect(result.quad[1]).toBeLessThan(result.quad[5]);
  });

  it('re-projects to a different bbox on demand (setGrid re-anchoring is behavior-preserving)', () => {
    const other: BBox = { west: 100, south: -40, east: 101, north: -39 };
    const a = projectFireQuad(bbox);
    const b = projectFireQuad(other);
    expect(b.latNorth).not.toBeCloseTo(a.latNorth, 3);
    expect(b.mercWest).not.toBeCloseTo(a.mercWest, 3);
  });
});

describe('row-to-texture-V orientation (row 0 = north)', () => {
  it('places grid row 0 cells at the front of the uploaded texel buffer, matching latNorth', () => {
    const bbox: BBox = { west: 0, south: -20, east: 1, north: 40 };
    const sim = engine(3, 2, bbox);
    const { gl, texImage2D } = createFakeGl();
    const { scheduled } = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    sim.grid.state[0] = CellState.Burned; // row 0, col 0
    sim.grid.state[5] = CellState.Burned; // row 2, col 1 (last cell)
    layer.setGrid(sim.grid);
    scheduled[0](0);

    const payload: Int32Array = texImage2D.mock.calls[0][8];
    // Row 0 (north, per grid.ts) occupies texel offset 0; the fragment
    // shader samples ty=0 at lat=latNorth. Decoding every texel and
    // cross-checking it against real engine grid state (rather than a
    // hardcoded expectation) ties CPU row order to the projection's north
    // edge without depending on WebGL rendering.
    for (let i = 0; i < sim.grid.size; i++) expect(decodeTexelAt(payload, i)).toEqual(expectedFields(sim, i));
    expect(decodeTexelAt(payload, 0).state).toBe(CellState.Burned);
    expect(decodeTexelAt(payload, sim.grid.size - 1).state).toBe(CellState.Burned);
    const projection = projectFireQuad(bbox);
    expect(projection.latNorth).toBeCloseTo(bbox.north * DEG2RAD, 12);
  });
});

describe('reset and invalidation lifecycle', () => {
  it('full invalidation repaints every cell for a crafted engine state', () => {
    const sim = engine(3, 3);
    sim.grid.state[0] = CellState.Burned;
    sim.grid.state[4] = CellState.Burning;
    sim.grid.ignitionTick[4] = sim.tick;
    const { gl, texImage2D } = createFakeGl();
    const { scheduled } = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    layer.setGrid(sim.grid);
    scheduled[0](0);

    const payload: Int32Array = texImage2D.mock.calls[0][8];
    for (let i = 0; i < sim.grid.size; i++) expect(decodeTexelAt(payload, i)).toEqual(expectedFields(sim, i));
    expect(layer.stats.fullUploads).toBe(1);
  });

  it('setGrid re-anchors geometry AND fully repaints when the grid is replaced', () => {
    const first = engine(2, 2, { west: 0, south: 0, east: 1, north: 1 });
    const second = engine(3, 5, { west: 10, south: 10, east: 12, north: 12 });
    const { gl, texImage2D } = createFakeGl();
    const { scheduled } = stubScheduling();
    let current = first;
    const layer = new FireRasterLayer(() => current, () => 'base', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    layer.setGrid(first.grid);
    scheduled[0](0);
    expect(layer.stats.fullUploads).toBe(1);

    current = second;
    layer.setGrid(second.grid);
    scheduled.at(-1)!(16);

    // A dimension change forces a fresh texImage2D allocation (fullUploads
    // again), never a partial band update — proven by the texel content
    // below, independent of which GL call performed the upload.
    expect(layer.stats.fullUploads).toBe(2);
    const lastCall = texImage2D.mock.calls.at(-1)!;
    const payload: Int32Array = lastCall[8];
    for (let i = 0; i < second.grid.size; i++) expect(decodeTexelAt(payload, i)).toEqual(expectedFields(second, i));

    const projection = projectFireQuad(second.grid.bbox);
    expect(projection.latNorth).toBeCloseTo(12 * DEG2RAD, 12);
  });

  it('paints a subsequent tick incrementally, leaving untouched cells alone', () => {
    const sim = engine(3, 3);
    const { gl, texImage2D } = createFakeGl();
    const { scheduled } = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    layer.setGrid(sim.grid);
    scheduled[0](0);
    const payload: Int32Array = texImage2D.mock.calls[0][8];
    const untouchedBefore = decodeTexelAt(payload, 8); // cell 8, never ignited

    expect(sim.ignite(1, 1)).toBe(true); // cell 4, center
    layer.tickUpdate();
    scheduled.at(-1)!(32);

    expect(decodeTexelAt(payload, 8)).toEqual(untouchedBefore);
    expect(decodeTexelAt(payload, 4)).toEqual(expectedFields(sim, 4));
  });
});

describe('burning → burned transitions', () => {
  it('a cell that burns out between paints renders the burned color afterward; a still-burning cell stays in the burning family', () => {
    const sim = engine(2, 2);
    const { gl, texImage2D } = createFakeGl();
    const { scheduled } = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    layer.setGrid(sim.grid);
    scheduled[0](0);
    const payload: Int32Array = texImage2D.mock.calls[0][8];

    expect(sim.ignite(0, 0)).toBe(true); // cell 0 — will be forced to burn out
    expect(sim.ignite(1, 1)).toBe(true); // cell 3 — left to burn normally
    sim.grid.burnTimer[0] = 1; // crafted: exactly one more step exhausts residence
    layer.tickUpdate();
    scheduled.at(-1)!(16);

    expect(decodeTexelAt(payload, 0)).toEqual(expectedFields(sim, 0));
    // "Burning is always opaque" (the old RGBA-alpha invariant) is now a
    // shader-time fact, not something visible in the uploaded texel; it is
    // proven once, directly against the shader algorithm, in
    // fireTexel.test.ts. Here we confirm the texel correctly records the
    // pre-burnout Burning state.
    expect(decodeTexelAt(payload, 0).state).toBe(CellState.Burning);

    sim.step();
    expect(sim.grid.state[0]).toBe(CellState.Burned);
    expect(sim.grid.state[3]).toBe(CellState.Burning);
    layer.tickUpdate();
    scheduled.at(-1)!(48);

    expect(decodeTexelAt(payload, 0)).toEqual(expectedFields(sim, 0));
    expect(decodeTexelAt(payload, 3)).toEqual(expectedFields(sim, 3));
    // Design-agnostic family distinction: burned and burning are different
    // states, and — cross-checked against the verified shader-color mirror
    // (fireTexel.test.ts proves it matches the real CPU ramp) — always
    // render as visually distinct colors, not just distinct state codes.
    const burnedTexel = decodeTexelAt(payload, 0);
    const burningTexel = decodeTexelAt(payload, 3);
    expect(burnedTexel.state).not.toBe(burningTexel.state);
    const burnedColor = computeDataTexelColor(sim.tick, 0, burnedTexel);
    const burningColor = computeDataTexelColor(sim.tick, 3, burningTexel);
    expect([...burnedColor]).not.toEqual([...burningColor]);
  });
});

describe('hidden-tab scheduling', () => {
  it('defers upload work while hidden, coalesces missed updates, and flushes exactly once when visible', () => {
    const sim = engine(4, 3); // 12 cells; rows 1 and 3 used below
    const { gl, texImage2D, texSubImage2D } = createFakeGl();
    const { scheduled, timers, visibilityHandlers, documentRef } = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    layer.onAdd({ triggerRepaint: vi.fn() } as never, gl as never);
    layer.setGrid(sim.grid);
    scheduled[0](0); // initial full upload flushes while visible
    const payload: Int32Array = texImage2D.mock.calls[0][8];
    texImage2D.mockClear();
    texSubImage2D.mockClear();

    documentRef.hidden = true;
    expect(sim.ignite(1, 0)).toBe(true); // row 1, index 3
    layer.tickUpdate();
    expect(timers).toHaveLength(1); // hidden branch: window.setTimeout, not RAF
    expect(scheduled).toHaveLength(1); // no new RAF scheduled
    expect(texImage2D).not.toHaveBeenCalled();
    expect(texSubImage2D).not.toHaveBeenCalled(); // tickUpdate schedules no upload work while hidden

    expect(sim.ignite(3, 2)).toBe(true); // row 3, index 11
    layer.tickUpdate();
    expect(timers).toHaveLength(1); // coalesced: still only the one pending flush
    expect(texImage2D).not.toHaveBeenCalled();
    expect(texSubImage2D).not.toHaveBeenCalled();

    documentRef.hidden = false;
    expect(visibilityHandlers).toHaveLength(1);
    visibilityHandlers[0](); // visibilitychange -> visible
    // A flush is already in flight; visibilitychange must not double-schedule.
    expect(timers).toHaveLength(1);
    expect(scheduled).toHaveLength(1);
    expect(texImage2D).not.toHaveBeenCalled();
    expect(texSubImage2D).not.toHaveBeenCalled();

    timers[0]!.fn(); // the pending hidden-flush timer fires
    expect(texImage2D.mock.calls.length + texSubImage2D.mock.calls.length).toBe(1); // exactly one flush

    expect(decodeTexelAt(payload, 3)).toEqual(expectedFields(sim, 3)); // reflects all missed updates
    expect(decodeTexelAt(payload, 11)).toEqual(expectedFields(sim, 11));
  });
});

describe('WebGL resource cleanup and re-add', () => {
  it('onRemove deletes the texture, position buffer, every cached program, and detaches the visibilitychange listener', () => {
    const sim = engine();
    const { gl, deleteTexture, deleteBuffer, deleteProgram } = createFakeGl();
    const { addEventListener, removeEventListener } = stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    const map = { triggerRepaint: vi.fn() } as never;
    layer.onAdd(map, gl as never);
    layer.setGrid(sim.grid);
    layer.render(gl as never, { ...RENDER_OPTIONS, shaderData: { ...RENDER_OPTIONS.shaderData, variantName: 'a' } });
    layer.render(gl as never, { ...RENDER_OPTIONS, shaderData: { ...RENDER_OPTIONS.shaderData, variantName: 'b' } });
    expect(gl.createProgram).toHaveBeenCalledTimes(2);
    const addedHandler = addEventListener.mock.calls[0][1];

    layer.onRemove(map, gl as never);

    expect(deleteTexture).toHaveBeenCalledWith({ id: 'tex' });
    expect(deleteBuffer).toHaveBeenCalledWith({ id: 'buf' });
    expect(deleteProgram).toHaveBeenCalledTimes(2);
    expect(removeEventListener).toHaveBeenCalledWith('visibilitychange', addedHandler);
  });

  it('onAdd after onRemove reinitializes and renders without stale handles', () => {
    const sim = engine();
    const { gl } = createFakeGl();
    stubScheduling();
    const layer = new FireRasterLayer(() => sim, () => 'base', () => null, () => '1h');
    const map = { triggerRepaint: vi.fn() } as never;
    layer.onAdd(map, gl as never);
    layer.setGrid(sim.grid);
    layer.render(gl as never, RENDER_OPTIONS);
    layer.onRemove(map, gl as never);

    expect(() => layer.onAdd(map, gl as never)).not.toThrow();
    expect(gl.createTexture).toHaveBeenCalledTimes(2);
    expect(gl.createBuffer).toHaveBeenCalledTimes(2);
    // Grid dimensions are retained across onRemove/onAdd, so a fresh texture
    // upload is scheduled immediately rather than waiting for another setGrid.
    expect(() => layer.render(gl as never, RENDER_OPTIONS)).not.toThrow();
    expect(gl.createProgram).toHaveBeenCalledTimes(2); // program cache was cleared, rebuilt fresh
  });
});
