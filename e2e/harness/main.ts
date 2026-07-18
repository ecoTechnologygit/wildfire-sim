import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { SimulationEngine } from '../../src/engine/engine';
import { bboxFromCenter, gridConfigFromBBox } from '../../src/engine/grid';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../src/engine/data/synthetic';
import { ConstantEnvironmentField, DEFAULT_ENV, FBFM, type BBox } from '../../src/engine/types';
import { FireRasterLayer } from '../../src/ui/fireLayer';

/**
 * Minimal, network-free MapLibre host for the fire-layer Playwright smoke.
 *
 * This intentionally does NOT boot the production `App`/store: the real app
 * is fail-closed on live USGS/LANDFIRE/gridMET data by design (T3/T4/T8
 * decisions) and has no synthetic bypass in production. Instead this harness
 * wires the SAME `FireRasterLayer` the app uses to a real `maplibregl.Map`
 * and a `SimulationEngine` built from the repo's own existing deterministic
 * synthetic/offline providers (`engine/data/synthetic.ts` — the same fixtures
 * every engine/fireLayer unit test already relies on), so the smoke exercises
 * the real GPU/compositor path with a fixed seed and zero network calls.
 */

const SEED = 4242;
const CENTER_LAT = 39.5;
const CENTER_LNG = -121.5;
const SPAN_M = 4_000;
const GRID_COLS = 48;

function providers() {
  return {
    elevation: uniformElevation(500),
    fuel: uniformFuel(FBFM.GR2),
    deadFuelMoisture: benchmarkDeadFuelMoisture,
  };
}

function buildEngine(bbox: BBox, seed: number): SimulationEngine {
  const grid = gridConfigFromBBox(bbox, seed, GRID_COLS);
  return new SimulationEngine({
    grid,
    providers: providers(),
    factors: [],
    environmentField: new ConstantEnvironmentField(DEFAULT_ENV),
  });
}

let engine = buildEngine(bboxFromCenter(CENTER_LAT, CENTER_LNG, SPAN_M), SEED);

const container = document.getElementById('map')!;
const map = new maplibregl.Map({
  container,
  style: {
    version: 8,
    sources: {},
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0b0e11' } }],
  },
  center: [CENTER_LNG, CENTER_LAT],
  zoom: 13,
  attributionControl: false,
  // Guarantees the WebGL canvas readback below sees the last-painted frame,
  // independent of implementation-defined implicit-clear timing.
  canvasContextAttributes: { preserveDrawingBuffer: true },
});

const fireLayer = new FireRasterLayer(() => engine, () => 'base', () => null, () => '1h');

let ready = false;
let offTick: (() => void) | null = null;

function wireEngine(): void {
  offTick?.();
  offTick = engine.onTick(() => fireLayer.tickUpdate());
}

map.on('load', () => {
  map.addLayer(fireLayer);
  fireLayer.setGrid(engine.grid);
  wireEngine();
  ready = true;
});

map.on('click', (e) => {
  const cell = engine.grid.lngLatToCell(e.lngLat.lng, e.lngLat.lat);
  if (cell) engine.ignite(cell.row, cell.col);
});

interface FireLayerHarness {
  isReady(): boolean;
  tick(n?: number): void;
  gridCenterLngLat(): { lng: number; lat: number };
  cellCenterScreen(lng: number, lat: number): { x: number; y: number };
  /** Cancels any in-flight pan/zoom easing (e.g. drag-release inertia) so getBounds() below is the final settled view. */
  stopCamera(): void;
  /** Mirrors the store's `captureViewArea`: current map bounds -> a fresh grid + engine, same synthetic providers. */
  captureViewArea(): BBox;
  /** Canvas readback (CSS-pixel input, internally scaled by devicePixelRatio) at a known screen location. */
  readCanvasPixel(cssX: number, cssY: number): [number, number, number, number];
}

const harness: FireLayerHarness = {
  isReady: () => ready,
  tick(n = 1) {
    for (let i = 0; i < n; i++) engine.step();
  },
  gridCenterLngLat() {
    const { rows, cols } = engine.grid;
    return engine.grid.cellCenterLngLat(engine.grid.idx((rows / 2) | 0, (cols / 2) | 0));
  },
  cellCenterScreen(lng, lat) {
    const p = map.project([lng, lat]);
    return { x: p.x, y: p.y };
  },
  stopCamera() {
    map.stop();
  },
  captureViewArea() {
    const b = map.getBounds();
    const bbox: BBox = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    engine = buildEngine(bbox, engine.grid.seed);
    fireLayer.setGrid(engine.grid);
    wireEngine();
    return bbox;
  },
  readCanvasPixel(cssX, cssY) {
    const canvas = container.querySelector('canvas')!;
    const scale = window.devicePixelRatio || 1;
    const tmp = document.createElement('canvas');
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    const ctx = tmp.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(Math.round(cssX * scale), Math.round(cssY * scale), 1, 1).data;
    return [data[0], data[1], data[2], data[3]];
  },
};

declare global {
  interface Window {
    __harness: FireLayerHarness;
  }
}
window.__harness = harness;
