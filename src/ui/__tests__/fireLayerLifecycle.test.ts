import { afterEach, describe, expect, it, vi } from 'vitest';
import maplibregl from 'maplibre-gl';
import { SimulationEngine } from '../../engine/engine';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM, type BBox } from '../../engine/types';
import { FireRasterLayer, projectFireQuad, writeRasterCell } from '../fireLayer';

/**
 * T18: behavioral coverage for the fire layer's T17-invariant surface —
 * projection/geo mapping, reset/invalidation, burning→burned lifecycle,
 * hidden-tab scheduling, and WebGL resource cleanup. Extends the fake-GL
 * harness pattern established in fireLayer.test.ts (same document/RAF
 * stubs, mocked GL fns, layer.stats). Upload/texel/ramp mechanics are
 * T17's own future acceptance criteria and are deliberately not asserted
 * here beyond a burning-vs-burned family distinction.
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

/** Full-grid scratch write of `writeRasterCell` for one cell, sized so the index*4 offset lands in range. */
function cellColor(sim: SimulationEngine, index: number): number[] {
  const scratch = new Uint8Array(sim.grid.size * 4);
  writeRasterCell(sim, index, 'base', null, scratch);
  return [...scratch.slice(index * 4, index * 4 + 4)];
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
  it('places grid row 0 cells at the front of the uploaded pixel buffer, matching latNorth', () => {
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

    const pixels: Uint8Array = texImage2D.mock.calls[0][8];
    const expected = new Uint8Array(sim.grid.size * 4);
    for (let i = 0; i < sim.grid.size; i++) writeRasterCell(sim, i, 'base', null, expected);
    // Row 0 (north, per grid.ts) occupies pixel buffer offset 0; the fragment
    // shader samples ty=0 at lat=latNorth, so this ties CPU row order to the
    // projection's north edge without depending on WebGL rendering.
    expect([...pixels.slice(0, 8)]).toEqual([...expected.slice(0, 8)]);
    expect([...pixels]).toEqual([...expected]);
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

    const pixels: Uint8Array = texImage2D.mock.calls[0][8];
    const expected = new Uint8Array(sim.grid.size * 4);
    for (let i = 0; i < sim.grid.size; i++) writeRasterCell(sim, i, 'base', null, expected);
    expect([...pixels]).toEqual([...expected]);
    expect(layer.stats.fullUploads).toBe(1);
  });

  it('setGrid re-anchors geometry AND fully repaints when the grid is replaced', () => {
    const first = engine(2, 2, { west: 0, south: 0, east: 1, north: 1 });
    const second = engine(3, 5, { west: 10, south: 10, east: 12, north: 12 });
    const { gl, texImage2D, texSubImage2D } = createFakeGl();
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
    // again), never a partial band upload.
    expect(layer.stats.fullUploads).toBe(2);
    expect(texSubImage2D).not.toHaveBeenCalled();
    const lastCall = texImage2D.mock.calls.at(-1)!;
    expect(lastCall[3]).toBe(second.grid.cols);
    expect(lastCall[4]).toBe(second.grid.rows);
    const pixels: Uint8Array = lastCall[8];
    const expected = new Uint8Array(second.grid.size * 4);
    for (let i = 0; i < second.grid.size; i++) writeRasterCell(second, i, 'base', null, expected);
    expect([...pixels]).toEqual([...expected]);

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
    const pixels: Uint8Array = texImage2D.mock.calls[0][8];
    const untouchedBefore = [...pixels.slice(8 * 4, 9 * 4)]; // cell 8, never ignited

    expect(sim.ignite(1, 1)).toBe(true); // cell 4, center
    layer.tickUpdate();
    scheduled.at(-1)!(32);

    const untouchedAfter = [...pixels.slice(8 * 4, 9 * 4)];
    expect(untouchedAfter).toEqual(untouchedBefore);
    const expected = cellColor(sim, 4);
    expect([...pixels.slice(4 * 4, 5 * 4)]).toEqual(expected);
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
    const pixels: Uint8Array = texImage2D.mock.calls[0][8];

    expect(sim.ignite(0, 0)).toBe(true); // cell 0 — will be forced to burn out
    expect(sim.ignite(1, 1)).toBe(true); // cell 3 — left to burn normally
    sim.grid.burnTimer[0] = 1; // crafted: exactly one more step exhausts residence
    layer.tickUpdate();
    scheduled.at(-1)!(16);

    const preStep = cellColor(sim, 0);
    expect([...pixels.slice(0, 4)]).toEqual(preStep);
    expect(pixels[3]).toBe(255); // burning is always opaque

    sim.step();
    expect(sim.grid.state[0]).toBe(CellState.Burned);
    expect(sim.grid.state[3]).toBe(CellState.Burning);
    layer.tickUpdate();
    scheduled.at(-1)!(48);

    const burnedExpected = cellColor(sim, 0);
    const stillBurningExpected = cellColor(sim, 3);
    expect([...pixels.slice(0, 4)]).toEqual(burnedExpected);
    expect([...pixels.slice(12, 16)]).toEqual(stillBurningExpected);
    // Design-agnostic family distinction: burned and burning render differently.
    expect([...pixels.slice(0, 4)]).not.toEqual([...pixels.slice(12, 16)]);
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
    const pixels: Uint8Array = texImage2D.mock.calls[0][8];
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

    const expected3 = cellColor(sim, 3);
    const expected11 = cellColor(sim, 11);
    expect([...pixels.slice(3 * 4, 4 * 4)]).toEqual(expected3); // reflects all missed updates
    expect([...pixels.slice(11 * 4, 12 * 4)]).toEqual(expected11);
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
