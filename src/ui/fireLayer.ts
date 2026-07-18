import maplibregl from 'maplibre-gl';
import { CellState, FUEL_GROUPS, FUEL_MODELS, type BBox } from '../engine/types';
import type { SimulationEngine } from '../engine/engine';
import { CrownClassification } from '../engine/crown';
import type { SimGrid } from '../engine/grid';
import type { DisplayMode } from '../state/store';
import type { ElevationColorScale } from './elevationLayer';
import { writeMoistureColor, type MoistureClass } from './moistureLayer';
import { writeFireOutputsColor, type FireOutputQuantity } from './fireOutputsLayer';

/**
 * Custom WebGL layer rendering the fire/fuel raster.
 *
 * Design goals (vs. the previous CanvasSource approach):
 * - CPU: incremental per-tick painting — only burning cells, cells that just
 *   burned out, and full repaints on explicit invalidation. O(front), not
 *   O(grid), per tick.
 * - GPU: one persistent RGBA texture; uploads are dirty ROW-BAND
 *   `texSubImage2D` calls coalesced to at most one per animation frame.
 *   An idle map renders nothing (no self-perpetuating render loop).
 * - Hidden tabs: rAF does not fire, so scheduling falls back to a slow timer
 *   and flushes on visibilitychange — no stale frames.
 * - Geometry: the quad is drawn through MapLibre's `projectTile` prelude and
 *   the fragment shader converts mercator y back to LATITUDE (Gudermannian),
 *   so texture rows — which are uniform in latitude — land exactly where
 *   they belong at any area size. This removes the linear-in-mercator quad
 *   approximation entirely.
 */

/** Fire front color ramp by cell age (fresh → smoldering). */
const EMBER_RAMP: readonly [number, number, number][] = [
  [255, 236, 170],
  [255, 196, 92],
  [255, 122, 41],
  [255, 90, 31],
  [214, 58, 20],
  [176, 42, 16],
];
const AGE_BUCKETS = [0, 1, 3, 6, 10];

/** Fuel tint lookup indexed by FBFM40 code — one byte read per channel. */
const FUEL_TINT = (() => {
  const r = new Uint8Array(256);
  const g = new Uint8Array(256);
  const b = new Uint8Array(256);
  const a = new Uint8Array(256);
  for (const m of FUEL_MODELS) {
    const group = FUEL_GROUPS[m.group];
    r[m.code] = group.color[0];
    g[m.code] = group.color[1];
    b[m.code] = group.color[2];
    a[m.code] = group.overlayAlpha;
  }
  return { r, g, b, a };
})();

/** Allocation-free CPU composition contract: fire/burn always wins over data tint. */
export function writeRasterCell(
  engine: SimulationEngine,
  index: number,
  mode: DisplayMode,
  elevation: ElevationColorScale | null,
  output: Uint8Array,
  moistureClass: MoistureClass = '1h',
  fireOutputQuantity: FireOutputQuantity = 'arrival',
): void {
  // FIRE OUTPUTS bypasses the fire/burn-state precedence below: it colors
  // every ignited cell (burning or burned) by its persisted/derived
  // quantity, not by ember age or the fixed burned-out tint. Every other
  // mode falls through unchanged — this is the sole T14 touch point here.
  if (mode === 'outputs') {
    writeFireOutputsColor(engine, index, fireOutputQuantity, output);
    return;
  }
  const grid = engine.grid;
  const offset = index * 4;
  const state = grid.state[index];
  if (state === CellState.Burning) {
    const age = engine.tick - grid.ignitionTick[index];
    let bucket = 5;
    for (let i = 0; i < AGE_BUCKETS.length; i++) {
      if (age <= AGE_BUCKETS[i]) {
        bucket = i;
        break;
      }
    }
    const jitter = (((index * 2654435761) >>> 29) & 7) - 3;
    const color = EMBER_RAMP[bucket];
    const attribution = grid.ignitionAttribution[index];
    // Fire state remains the first branch (and always has opaque precedence);
    // a cool channel marker makes the persisted ember/both raster inspectable.
    const crown = grid.crownClassification[index];
    output[offset] = crown === CrownClassification.CrownInitiated ? 255 : Math.min(255, color[0] + jitter * 4);
    output[offset + 1] = attribution === 2 ? 210
      : crown === CrownClassification.CrownInitiated ? 64
        : Math.max(0, color[1] + jitter * 3);
    output[offset + 2] = attribution === 2 ? 255
      : attribution === 3 ? 180
        : crown === CrownClassification.CrownInitiated ? 210
          : crown === CrownClassification.Rejected ? 104
            : color[2];
    output[offset + 3] = 255;
  } else if (state === CellState.Burned) {
    output[offset] = 24;
    output[offset + 1] = 19;
    output[offset + 2] = 15;
    output[offset + 3] = 214;
  } else if (mode === 'fuel') {
    const code = grid.fuel[index];
    output[offset] = FUEL_TINT.r[code];
    output[offset + 1] = FUEL_TINT.g[code];
    output[offset + 2] = FUEL_TINT.b[code];
    output[offset + 3] = FUEL_TINT.a[code];
  } else if (mode === 'elevation' && elevation?.rgba.length === grid.size * 4) {
    output[offset] = elevation.rgba[offset];
    output[offset + 1] = elevation.rgba[offset + 1];
    output[offset + 2] = elevation.rgba[offset + 2];
    output[offset + 3] = elevation.rgba[offset + 3];
  } else if (mode === 'moisture') {
    writeMoistureColor(grid, index, moistureClass, output);
  } else {
    output[offset + 3] = 0;
  }
}

const OPACITY = 0.92;
const HIDDEN_FLUSH_MS = 150;
const DEG2RAD = Math.PI / 180;

/** Mercator quad corners + latitude bounds for a bbox — TRIANGLE_STRIP order NW, NE, SW, SE. */
export interface FireQuadProjection {
  readonly quad: readonly [number, number, number, number, number, number, number, number];
  readonly mercWest: number;
  readonly mercEast: number;
  readonly latNorth: number;
  readonly latSouth: number;
}

/**
 * Pure projection of a bbox to the fire layer's screen quad + latitude
 * bounds. Row 0 of the grid (the NORTH edge, see grid.ts) is what the
 * fragment shader samples at `latNorth` — swapping north/south here
 * misplaces the raster onto the mirrored latitude.
 */
export function projectFireQuad(bbox: BBox): FireQuadProjection {
  const { west, south, east, north } = bbox;
  const nw = maplibregl.MercatorCoordinate.fromLngLat({ lng: west, lat: north });
  const se = maplibregl.MercatorCoordinate.fromLngLat({ lng: east, lat: south });
  return {
    quad: [nw.x, nw.y, se.x, nw.y, nw.x, se.y, se.x, se.y],
    mercWest: nw.x,
    mercEast: se.x,
    latNorth: north * DEG2RAD,
    latSouth: south * DEG2RAD,
  };
}

const VERTEX_BODY = `
in vec2 a_pos;
out vec2 v_merc;
void main() {
    v_merc = a_pos;
    gl_Position = projectTile(a_pos);
}`;

const FRAGMENT_SOURCE = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_mercWest;
uniform float u_mercEast;
uniform float u_latNorth;
uniform float u_latSouth;
uniform float u_opacity;
in vec2 v_merc;
out vec4 fragColor;
const float PI = 3.141592653589793;
void main() {
    float tx = (v_merc.x - u_mercWest) / (u_mercEast - u_mercWest);
    // Web-mercator y -> latitude (Gudermannian). Texture rows are uniform in
    // latitude; the screen quad is uniform in mercator y.
    float lat = 2.0 * atan(exp(PI * (1.0 - 2.0 * v_merc.y))) - PI * 0.5;
    float ty = (u_latNorth - lat) / (u_latNorth - u_latSouth);
    vec4 c = texture(u_tex, vec2(clamp(tx, 0.0, 1.0), clamp(ty, 0.0, 1.0)));
    fragColor = vec4(c.rgb, c.a * u_opacity);
}`;

interface ProgramInfo {
  program: WebGLProgram;
  aPos: number;
  uProjMatrix: WebGLUniformLocation | null;
  uProjFallbackMatrix: WebGLUniformLocation | null;
  uProjTileMercCoords: WebGLUniformLocation | null;
  uProjClippingPlane: WebGLUniformLocation | null;
  uProjTransition: WebGLUniformLocation | null;
  uTex: WebGLUniformLocation | null;
  uMercWest: WebGLUniformLocation | null;
  uMercEast: WebGLUniformLocation | null;
  uLatNorth: WebGLUniformLocation | null;
  uLatSouth: WebGLUniformLocation | null;
  uOpacity: WebGLUniformLocation | null;
}

export class FireRasterLayer implements maplibregl.CustomLayerInterface {
  readonly id = 'fire-raster';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;

  /** Dev introspection counters (uploads since creation). */
  readonly stats = { fullUploads: 0, bandUploads: 0, bandRows: 0, cpuTickPaints: 0 };

  private map: maplibregl.Map | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private texture: WebGLTexture | null = null;
  private texCols = 0;
  private texRows = 0;
  private posBuffer: WebGLBuffer | null = null;
  private quadDirty = true;
  private programs = new Map<string, ProgramInfo>();

  private cols = 0;
  private rows = 0;
  private pixels = new Uint8Array(0);
  private quad = new Float32Array(8);
  private mercWest = 0;
  private mercEast = 1;
  private latNorth = 0;
  private latSouth = 0;

  private prevBurning = new Int32Array(0);
  private prevBurningCount = 0;
  private dirtyMinRow = Number.POSITIVE_INFINITY;
  private dirtyMaxRow = -1;
  private fullDirty = false;
  private flushQueued = false;
  private disposed = false;

  constructor(
    private readonly engineRef: () => SimulationEngine,
    private readonly displayModeRef: () => DisplayMode,
    private readonly elevationScaleRef: () => ElevationColorScale | null,
    private readonly moistureClassRef: () => MoistureClass = () => '1h',
    private readonly fireOutputQuantityRef: () => FireOutputQuantity = () => 'arrival',
  ) {}

  private readonly onVisibility = () => {
    if (!document.hidden && (this.fullDirty || this.dirtyMaxRow >= 0)) this.scheduleFlush();
  };

  private readonly runScheduledFlush = () => {
    this.flushQueued = false;
    this.flush();
  };

  /* ── CustomLayerInterface ─────────────────────────────────────────────── */

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    this.gl = gl as WebGL2RenderingContext;
    this.texture = this.gl.createTexture();
    this.texCols = 0;
    this.texRows = 0;
    this.posBuffer = this.gl.createBuffer();
    this.quadDirty = true;
    if (this.pixels.length > 0) {
      this.fullDirty = true;
      this.scheduleFlush();
    }
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  onRemove(_map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.disposed = true;
    if (this.texture) gl.deleteTexture(this.texture);
    if (this.posBuffer) gl.deleteBuffer(this.posBuffer);
    for (const p of this.programs.values()) gl.deleteProgram(p.program);
    this.programs.clear();
    this.texture = null;
    this.posBuffer = null;
    this.gl = null;
    this.map = null;
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, options: maplibregl.CustomRenderMethodInput): void {
    if (!this.texture || !this.posBuffer || this.rows === 0) return;
    const gl2 = gl as WebGL2RenderingContext;
    const info = this.getProgram(gl2, options.shaderData);
    if (!info) return;

    gl2.useProgram(info.program);
    const pd = options.defaultProjectionData;
    gl2.uniformMatrix4fv(info.uProjMatrix, false, pd.mainMatrix);
    gl2.uniformMatrix4fv(info.uProjFallbackMatrix, false, pd.fallbackMatrix);
    gl2.uniform4f(info.uProjTileMercCoords, ...pd.tileMercatorCoords);
    gl2.uniform4f(info.uProjClippingPlane, ...pd.clippingPlane);
    gl2.uniform1f(info.uProjTransition, pd.projectionTransition);
    gl2.uniform1f(info.uMercWest, this.mercWest);
    gl2.uniform1f(info.uMercEast, this.mercEast);
    gl2.uniform1f(info.uLatNorth, this.latNorth);
    gl2.uniform1f(info.uLatSouth, this.latSouth);
    gl2.uniform1f(info.uOpacity, OPACITY);

    gl2.bindBuffer(gl2.ARRAY_BUFFER, this.posBuffer);
    if (this.quadDirty) {
      gl2.bufferData(gl2.ARRAY_BUFFER, this.quad, gl2.STATIC_DRAW);
      this.quadDirty = false;
    }
    gl2.enableVertexAttribArray(info.aPos);
    gl2.vertexAttribPointer(info.aPos, 2, gl2.FLOAT, false, 0, 0);

    gl2.activeTexture(gl2.TEXTURE0);
    gl2.bindTexture(gl2.TEXTURE_2D, this.texture);
    gl2.uniform1i(info.uTex, 0);

    gl2.disable(gl2.DEPTH_TEST);
    gl2.enable(gl2.BLEND);
    gl2.blendFuncSeparate(gl2.SRC_ALPHA, gl2.ONE_MINUS_SRC_ALPHA, gl2.ONE, gl2.ONE_MINUS_SRC_ALPHA);
    gl2.drawArrays(gl2.TRIANGLE_STRIP, 0, 4);
  }

  /* ── Public painting API ──────────────────────────────────────────────── */

  /** Re-anchor to a (new) grid: geometry, buffer size, full repaint. */
  setGrid(grid: SimGrid): void {
    this.cols = grid.cols;
    this.rows = grid.rows;
    if (this.pixels.length !== grid.size * 4) {
      this.pixels = new Uint8Array(grid.size * 4);
      this.prevBurning = new Int32Array(grid.size);
    }
    this.prevBurningCount = 0;
    const projection = projectFireQuad(grid.bbox);
    this.quad.set(projection.quad);
    this.mercWest = projection.mercWest;
    this.mercEast = projection.mercEast;
    this.latNorth = projection.latNorth;
    this.latSouth = projection.latSouth;
    this.quadDirty = true;
    this.invalidate();
  }

  /** Full CPU repaint (overlay toggle, reset, live fuel arrival, new grid). */
  invalidate(): void {
    const engine = this.engineRef();
    const grid = engine.grid;
    if (grid.cols !== this.cols || grid.rows !== this.rows) return; // setGrid pending
    for (let i = 0; i < grid.size; i++) this.paintCell(engine, i);
    const burning = engine.burningCells;
    this.prevBurningCount = burning.length;
    for (let i = 0; i < burning.length; i++) this.prevBurning[i] = burning[i];
    this.fullDirty = true;
    this.scheduleFlush();
  }

  /**
   * Incremental per-tick update: cells that stopped burning (state check on
   * the previous front) + the current front (age-ramp animation). O(front).
   */
  tickUpdate(): void {
    const engine = this.engineRef();
    const grid = engine.grid;
    if (grid.cols !== this.cols || grid.rows !== this.rows) return;
    const state = grid.state;
    for (let front = 0; front < this.prevBurningCount; front++) {
      const i = this.prevBurning[front];
      if (state[i] !== CellState.Burning) this.paintCell(engine, i);
    }
    const burning = engine.burningCells;
    for (let front = 0; front < burning.length; front++) this.paintCell(engine, burning[front]);
    this.prevBurningCount = burning.length;
    for (let front = 0; front < burning.length; front++) this.prevBurning[front] = burning[front];
    this.stats.cpuTickPaints++;
    this.scheduleFlush();
  }

  /* ── Internals ────────────────────────────────────────────────────────── */

  private paintCell(engine: SimulationEngine, i: number): void {
    writeRasterCell(engine, i, this.displayModeRef(), this.elevationScaleRef(), this.pixels, this.moistureClassRef(), this.fireOutputQuantityRef());
    const row = (i / this.cols) | 0;
    if (row < this.dirtyMinRow) this.dirtyMinRow = row;
    if (row > this.dirtyMaxRow) this.dirtyMaxRow = row;
  }

  /** GPU upload coalescing: at most one flush per frame; timer when hidden. */
  private scheduleFlush(): void {
    if (this.flushQueued || this.disposed) return;
    this.flushQueued = true;
    if (typeof document !== 'undefined' && document.hidden) {
      window.setTimeout(this.runScheduledFlush, HIDDEN_FLUSH_MS);
    } else {
      requestAnimationFrame(this.runScheduledFlush);
    }
  }

  private flush(): void {
    const gl = this.gl;
    if (!gl || !this.texture || this.disposed || this.rows === 0) return;
    if (!this.fullDirty && this.dirtyMaxRow < 0) return;

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (this.texCols !== this.cols || this.texRows !== this.rows) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.cols, this.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
      this.texCols = this.cols;
      this.texRows = this.rows;
      this.stats.fullUploads++;
    } else if (this.fullDirty) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.cols, this.rows, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
      this.stats.fullUploads++;
    } else {
      // WebGL2 unpack-row controls upload a band directly from persistent full-grid storage.
      const y = this.dirtyMinRow;
      const h = this.dirtyMaxRow - this.dirtyMinRow + 1;
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.cols);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, this.cols, h, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      this.stats.bandUploads++;
      this.stats.bandRows += h;
    }
    this.fullDirty = false;
    this.dirtyMinRow = Number.POSITIVE_INFINITY;
    this.dirtyMaxRow = -1;
    this.map?.triggerRepaint();
  }

  private getProgram(
    gl: WebGL2RenderingContext,
    shaderData: maplibregl.CustomRenderMethodInput['shaderData'],
  ): ProgramInfo | null {
    const cached = this.programs.get(shaderData.variantName);
    if (cached) return cached;

    const vertexSource = `#version 300 es\n${shaderData.vertexShaderPrelude}\n${shaderData.define}\n${VERTEX_BODY}`;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!vs || !fs || !program) return null;
    gl.shaderSource(vs, vertexSource);
    gl.compileShader(vs);
    gl.shaderSource(fs, FRAGMENT_SOURCE);
    gl.compileShader(fs);
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      // Surface shader bugs loudly in dev; layer silently skips rendering.
      console.error('fire-raster shader link failed:', gl.getProgramInfoLog(program), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs));
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteProgram(program);
      return null;
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    const info: ProgramInfo = {
      program,
      aPos: gl.getAttribLocation(program, 'a_pos'),
      uProjMatrix: gl.getUniformLocation(program, 'u_projection_matrix'),
      uProjFallbackMatrix: gl.getUniformLocation(program, 'u_projection_fallback_matrix'),
      uProjTileMercCoords: gl.getUniformLocation(program, 'u_projection_tile_mercator_coords'),
      uProjClippingPlane: gl.getUniformLocation(program, 'u_projection_clipping_plane'),
      uProjTransition: gl.getUniformLocation(program, 'u_projection_transition'),
      uTex: gl.getUniformLocation(program, 'u_tex'),
      uMercWest: gl.getUniformLocation(program, 'u_mercWest'),
      uMercEast: gl.getUniformLocation(program, 'u_mercEast'),
      uLatNorth: gl.getUniformLocation(program, 'u_latNorth'),
      uLatSouth: gl.getUniformLocation(program, 'u_latSouth'),
      uOpacity: gl.getUniformLocation(program, 'u_opacity'),
    };
    this.programs.set(shaderData.variantName, info);
    return info;
  }
}
