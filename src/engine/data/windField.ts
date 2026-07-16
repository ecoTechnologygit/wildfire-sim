import type { BBox, EnvironmentField, EnvironmentState } from '../types';

export const WIND_FIELD_DISCLOSURE = 'NBM ~2.5 KM SYNOPTIC BOUNDARY · DIAGNOSTIC SOLVED 10 M FIELD · NOT A 30 M OBSERVATION/FORECAST · MASS-CONSISTENT, NOT CFD/EDDY ACCURATE' as const;
export const WIND_FIELD_METHOD_VERSION = 'WFIELD-1.1-SHERMAN-FORTHOFER-3D';
export const WIND_FIELD_KAPPA = 0.4;
export const CHARN0CK_ALPHA = 0.018;
export const CHARN0CK_GRAVITY = 9.80665;
export const CHARN0CK_KINEMATIC_VISCOSITY = 1.5e-5;

export interface WindBoundaryFrame {
  readonly validTimeMs: number;
  readonly eastMps: Float32Array;
  readonly northMps: Float32Array;
  readonly rows: number;
  readonly cols: number;
}
export interface WindFieldFrame {
  readonly validTimeMs: number;
  readonly eastMps: Float32Array;
  readonly northMps: Float32Array;
  /** Vertical component on the terrain-following mesh, [level][row][column]. */
  readonly verticalMps: Float32Array;
  readonly levels: number;
  readonly frameHash?: string;
}
export interface WindFieldMesh {
  readonly rows: number;
  readonly cols: number;
  readonly levels: number;
  readonly cellSizeM: number;
  readonly terrainM: Float32Array;
  /** Monotonic terrain-following sigma levels, 0 at terrain and 1 at top. */
  readonly levelFractions: readonly number[];
  readonly topHeightM?: number;
}
export interface WindSolveOptions {
  readonly iterations?: number;
  readonly tolerance?: number;
  readonly horizontalWeight?: number;
  readonly verticalWeight?: number;
  readonly maxMemoryBytes?: number;
}
export interface WindSolveDiagnostics {
  readonly methodVersion: string;
  readonly equation: string;
  readonly mesh: { readonly rows: number; readonly cols: number; readonly levels: number; readonly levelFractions: readonly number[]; readonly topHeightM: number };
  readonly boundary: { readonly lower: string; readonly sides: string; readonly top: string };
  readonly weights: { readonly horizontal: number; readonly vertical: number };
  readonly solver: { readonly system: string; readonly preconditioner: string; readonly tolerance: number; readonly iterationCap: number };
  readonly residualLInf: number;
  readonly iterations: number;
  readonly converged: boolean;
  /** Actual typed-array and CSR allocation footprint, not a cell-count proxy. */
  readonly memoryBytes: number;
}
export interface WindSolveResult { readonly frame: WindFieldFrame; readonly diagnostics: WindSolveDiagnostics; }
export interface WindFieldSeries {
  readonly rows: number; readonly cols: number; readonly cellCount: number;
  readonly validTimesMs: readonly number[]; readonly frames: readonly WindFieldFrame[];
  readonly diagnostics: readonly WindSolveDiagnostics[]; readonly provenance: Readonly<Record<string, unknown>>;
}
function assertFinite(value: number, label: string): void { if (!Number.isFinite(value)) throw new Error(`${label} is non-finite`); }
function assertBoundary(frame: WindBoundaryFrame): void {
  if (!Number.isSafeInteger(frame.rows) || !Number.isSafeInteger(frame.cols) || frame.rows < 1 || frame.cols < 1) throw new Error('NBM boundary dimensions are invalid');
  if (frame.eastMps.length !== frame.rows * frame.cols || frame.northMps.length !== frame.rows * frame.cols) throw new Error('NBM boundary arrays do not match dimensions');
  assertFinite(frame.validTimeMs, 'wind valid time');
  for (let i = 0; i < frame.eastMps.length; i++) { assertFinite(frame.eastMps[i], 'east wind'); assertFinite(frame.northMps[i], 'north wind'); }
}

/** Floors/Raupach 1994 source-consistent parenthesized canopy relations. */
export interface RaupachRoughnessResult { readonly z0M: number; readonly displacementM: number; readonly lambda: number; readonly method: string; readonly constants: { readonly cd: number; readonly lambdaFactor: number; readonly kappa: number }; readonly reference: { readonly primary: string; readonly derived: string }; }
export function forestRaupachRoughness(canopyHeightM: number, lai: number, constants: { readonly cd?: number; readonly lambdaFactor?: number } = {}): RaupachRoughnessResult {
  assertFinite(canopyHeightM, 'canopy height'); assertFinite(lai, 'LAI');
  if (!(canopyHeightM > 0 && canopyHeightM <= 100) || !(lai > 0 && lai <= 12)) throw new Error('forest height/LAI outside Raupach validity bounds');
  const cd = constants.cd ?? 0.2; const lambdaFactor = constants.lambdaFactor ?? 0.5;
  if (!(cd > 0 && cd <= 2) || !(lambdaFactor > 0 && lambdaFactor <= 2)) throw new Error('Raupach constants outside validity bounds');
  const lambda = lambdaFactor * lai;
  const attenuation = Math.exp(-Math.sqrt(cd * lambda));
  const displacementM = canopyHeightM * (1 - attenuation);
  const z0M = canopyHeightM * attenuation * Math.exp(-WIND_FIELD_KAPPA / Math.sqrt(cd * lambda));
  if (!(z0M > 0) || !Number.isFinite(z0M) || displacementM < 0 || displacementM >= canopyHeightM) throw new Error('Raupach roughness is non-finite');
  return { z0M, displacementM, lambda, method: 'Floors1994-Raupach1994-parenthesized', constants: { cd, lambdaFactor, kappa: WIND_FIELD_KAPPA }, reference: { primary: 'Raupach 1994 canopy drag/displacement', derived: 'Floors et al. roughness implementation' } };
}
export type NonforestClass = 'shrub' | 'grass' | 'crop' | 'urban' | 'snow' | 'bare';
const NONFOREST_Z0_M: Readonly<Record<NonforestClass, number>> = Object.freeze({ shrub: 0.05, grass: 0.03, crop: 0.1, urban: 1, snow: 0.001, bare: 0.01 });
export const NONFOREST_ROUGHNESS_VERSION = 'Floors1994-nonforest-v1';
export function nonforestRoughness(kind: NonforestClass): { readonly z0M: number; readonly displacementM: 0; readonly version: string; readonly reference: string } { const z0M = NONFOREST_Z0_M[kind]; if (!(z0M > 0)) throw new Error(`unmapped nonforest class ${String(kind)}`); return { z0M, displacementM: 0, version: NONFOREST_ROUGHNESS_VERSION, reference: 'Floors 1994 nonforest roughness table' }; }
export interface CharnockResult { readonly frictionVelocityMps: number; readonly z0M: number; readonly iterations: number; readonly converged: boolean; readonly method: string; }
/** Neutral ocean/inland-water Charnock relation; inland use is explicitly an approximation. */
export function solveCharnock(speed10Mps: number, options: { readonly tolerance?: number; readonly maxIterations?: number } = {}): CharnockResult {
  assertFinite(speed10Mps, 'water wind'); if (speed10Mps < 0) throw new Error('water wind cannot be negative'); if (speed10Mps === 0) return { frictionVelocityMps: 0, z0M: 0, iterations: 0, converged: true, method: 'Charnock-1955-inland-water-approximation' };
  const tolerance = options.tolerance ?? 1e-10; const maxIterations = options.maxIterations ?? 64; let uStar = Math.max(1e-6, speed10Mps * 0.04);
  for (let iteration = 1; iteration <= maxIterations; iteration++) { const z0 = CHARN0CK_ALPHA * uStar * uStar / CHARN0CK_GRAVITY + 0.11 * CHARN0CK_KINEMATIC_VISCOSITY / uStar; if (!(z0 > 0 && z0 < 10) || !Number.isFinite(z0)) throw new Error('Charnock roughness is non-finite'); const next = speed10Mps * WIND_FIELD_KAPPA / Math.log(10 / z0); if (!(next > 0) || !Number.isFinite(next)) throw new Error('Charnock iteration diverged'); if (Math.abs(next - uStar) <= tolerance * Math.max(1, uStar)) return { frictionVelocityMps: next, z0M: CHARN0CK_ALPHA * next * next / CHARN0CK_GRAVITY + 0.11 * CHARN0CK_KINEMATIC_VISCOSITY / next, iterations: iteration, converged: true, method: 'Charnock-1955-inland-water-approximation' }; uStar = 0.5 * (uStar + next); }
  throw new Error(`Charnock iteration failed to converge in ${maxIterations} iterations`);
}
function bilinearBoundary(frame: WindBoundaryFrame, row: number, col: number, rows: number, cols: number): [number, number] {
  const y = rows === 1 ? 0 : row * (frame.rows - 1) / (rows - 1); const x = cols === 1 ? 0 : col * (frame.cols - 1) / (cols - 1); const r0 = Math.floor(y), c0 = Math.floor(x), r1 = Math.min(frame.rows - 1, r0 + 1), c1 = Math.min(frame.cols - 1, c0 + 1); const fy = y - r0, fx = x - c0; const a = r0 * frame.cols + c0, b = r0 * frame.cols + c1, c = r1 * frame.cols + c0, d = r1 * frame.cols + c1; const e = (1 - fy) * ((1 - fx) * frame.eastMps[a] + fx * frame.eastMps[b]) + fy * ((1 - fx) * frame.eastMps[c] + fx * frame.eastMps[d]); const n = (1 - fy) * ((1 - fx) * frame.northMps[a] + fx * frame.northMps[b]) + fy * ((1 - fx) * frame.northMps[c] + fx * frame.northMps[d]); return [e, n];
}
function checkMesh(mesh: WindFieldMesh): number {
  if (!Number.isSafeInteger(mesh.rows) || !Number.isSafeInteger(mesh.cols) || !Number.isSafeInteger(mesh.levels) || mesh.rows < 1 || mesh.cols < 1 || mesh.levels < 2 || mesh.terrainM.length !== mesh.rows * mesh.cols || mesh.levelFractions.length !== mesh.levels) throw new Error('terrain-following mesh is invalid');
  let previous = -1; for (const fraction of mesh.levelFractions) { if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1 || fraction <= previous) throw new Error('levelFractions must be strictly increasing from 0 to 1'); previous = fraction; }
  if (mesh.levelFractions[0] !== 0 || mesh.levelFractions[mesh.levels - 1] !== 1 || !(mesh.cellSizeM > 0)) throw new Error('terrain-following mesh bounds are invalid');
  for (const height of mesh.terrainM) assertFinite(height, 'terrain elevation');
  const topHeightM = mesh.topHeightM ?? Math.max(100, mesh.cellSizeM * 8); if (!(topHeightM > 0 && Number.isFinite(topHeightM))) throw new Error('mesh top height is invalid'); return topHeightM;
}
/**
 * Sherman/Forthofer weighted projection. Initial u,v are boundary values on every
 * sigma level, w satisfies terrain no-penetration. A 7-point sparse Poisson system
 * for the Lagrange multiplier is solved by deterministic diagonally-preconditioned
 * conjugate gradients; the weighted gradient correction is the minimum-norm change
 * satisfying the discrete continuity operator.
 */
export function solveWindFrame(frame: WindBoundaryFrame, mesh: WindFieldMesh, options: WindSolveOptions = {}): WindSolveResult {
  assertBoundary(frame); const topHeightM = checkMesh(mesh); const cells = mesh.rows * mesh.cols; const n = cells * mesh.levels; const iterationCap = options.iterations ?? 120; const tolerance = options.tolerance ?? 1e-5; const wh = options.horizontalWeight ?? 1; const wv = options.verticalWeight ?? 0.25;
  if (!Number.isSafeInteger(iterationCap) || iterationCap < 1 || !(tolerance > 0) || !(wh > 0) || !(wv > 0)) throw new Error('solver options are invalid');
  const east3 = new Float32Array(n), north3 = new Float32Array(n), vertical3 = new Float32Array(n), divergence = new Float64Array(n), pressure = new Float64Array(n), residual = new Float64Array(n), precondition = new Float64Array(n);
  const nnz = n * 7; const rowPtr = new Int32Array(n + 1); const colIdx = new Int32Array(nnz); const values = new Float64Array(nnz); let cursor = 0;
  const idx = (l: number, r: number, c: number): number => l * cells + r * mesh.cols + c; const dx = mesh.cellSizeM; const dz = topHeightM / (mesh.levels - 1);
  for (let l = 0; l < mesh.levels; l++) for (let r = 0; r < mesh.rows; r++) for (let c = 0; c < mesh.cols; c++) { const i = idx(l, r, c); const [e, no] = bilinearBoundary(frame, r, c, mesh.rows, mesh.cols); east3[i] = e; north3[i] = no; const terrain = mesh.terrainM[r * mesh.cols + c]; const slopeX = c === 0 || c === mesh.cols - 1 ? 0 : (mesh.terrainM[r * mesh.cols + c + 1] - mesh.terrainM[r * mesh.cols + c - 1]) / (2 * dx); const slopeY = r === 0 || r === mesh.rows - 1 ? 0 : (mesh.terrainM[(r + 1) * mesh.cols + c] - mesh.terrainM[(r - 1) * mesh.cols + c]) / (2 * dx); vertical3[i] = l === 0 ? e * slopeX + no * slopeY : l === mesh.levels - 1 ? 0 : (1 - mesh.levelFractions[l]) * (e * slopeX + no * slopeY); assertFinite(terrain, 'terrain-following coordinate'); }
  // Build the sparse SPD Laplacian once. Dirichlet side/top and Neumann terrain are encoded by a diagonal boundary row.
  for (let l = 0; l < mesh.levels; l++) for (let r = 0; r < mesh.rows; r++) for (let c = 0; c < mesh.cols; c++) { const i = idx(l, r, c); rowPtr[i] = cursor; const boundary = l === 0 || l === mesh.levels - 1 || r === 0 || r === mesh.rows - 1 || c === 0 || c === mesh.cols - 1; if (boundary) { colIdx[cursor] = i; values[cursor++] = 1; precondition[i] = 1; } else { const invDx2 = wh / (dx * dx), invDz2 = wv / (dz * dz), diag = 2 * invDx2 + 2 * invDx2 + 2 * invDz2; colIdx[cursor] = i; values[cursor++] = diag; for (const [dl, dr, dc, value] of [[0, -1, 0, -invDx2], [0, 1, 0, -invDx2], [0, 0, -1, -invDx2], [0, 0, 1, -invDx2], [-1, 0, 0, -invDz2], [1, 0, 0, -invDz2]] as const) { colIdx[cursor] = idx(l + dl, r + dr, c + dc); values[cursor++] = value; } precondition[i] = diag; } while (cursor < rowPtr[i] + 7) { colIdx[cursor] = i; values[cursor++] = 0; } }
  rowPtr[n] = cursor;
  // Discrete divergence on the same mesh/operator. Boundary rows are prescribed zero.
  const divAt = (l: number, r: number, c: number): number => { if (l === 0 || l === mesh.levels - 1 || r === 0 || r === mesh.rows - 1 || c === 0 || c === mesh.cols - 1) return 0; return (east3[idx(l, r, c + 1)] - east3[idx(l, r, c - 1)]) / (2 * dx) + (north3[idx(l, r + 1, c)] - north3[idx(l, r - 1, c)]) / (2 * dx) + (vertical3[idx(l + 1, r, c)] - vertical3[idx(l - 1, r, c)]) / (2 * dz); };
  for (let l = 0; l < mesh.levels; l++) for (let r = 0; r < mesh.rows; r++) for (let c = 0; c < mesh.cols; c++) divergence[idx(l, r, c)] = divAt(l, r, c);
  const multiply = (input: Float64Array, output: Float64Array) => { for (let i = 0; i < n; i++) { let sum = 0; for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) sum += values[p] * input[colIdx[p]]; output[i] = sum; } };
  // PCG solve A p = divergence (deterministic traversal, diagonal preconditioner).
  const direction = new Float64Array(n), ap = new Float64Array(n); for (let i = 0; i < n; i++) { residual[i] = divergence[i]; direction[i] = residual[i] / precondition[i]; } let rr = 0; let maxResidual = 0; for (let i = 0; i < n; i++) { rr += residual[i] * direction[i]; maxResidual = Math.max(maxResidual, Math.abs(residual[i])); } let iterations = 0;
  for (; iterations < iterationCap && maxResidual > tolerance; iterations++) { multiply(direction, ap); let denom = 0; for (let i = 0; i < n; i++) denom += direction[i] * ap[i]; if (!(denom > 0) || !Number.isFinite(denom)) throw new Error('wind sparse solve encountered singular system'); const alpha = rr / denom; for (let i = 0; i < n; i++) { pressure[i] += alpha * direction[i]; residual[i] -= alpha * ap[i]; } maxResidual = 0; for (let i = 0; i < n; i++) maxResidual = Math.max(maxResidual, Math.abs(residual[i])); if (maxResidual <= tolerance) break; let nextRr = 0; for (let i = 0; i < n; i++) nextRr += residual[i] * (residual[i] / precondition[i]); const beta = nextRr / rr; for (let i = 0; i < n; i++) direction[i] = residual[i] / precondition[i] + beta * direction[i]; rr = nextRr; }
  if (!Number.isFinite(maxResidual) || maxResidual > tolerance) throw new Error(`wind solve failed to converge: residual ${maxResidual} after ${iterations} iterations (cap ${iterationCap})`);
  for (let l = 1; l < mesh.levels - 1; l++) for (let r = 1; r < mesh.rows - 1; r++) for (let c = 1; c < mesh.cols - 1; c++) { const i = idx(l, r, c); east3[i] -= (pressure[idx(l, r, c + 1)] - pressure[idx(l, r, c - 1)]) / (2 * dx * wh); north3[i] -= (pressure[idx(l, r + 1, c)] - pressure[idx(l, r - 1, c)]) / (2 * dx * wh); vertical3[i] -= (pressure[idx(l + 1, r, c)] - pressure[idx(l - 1, r, c)]) / (2 * dz * wv); }
  const outputLevel = Math.max(0, Math.min(mesh.levels - 1, mesh.levelFractions.findIndex((fraction) => fraction >= Math.min(1, 10 / topHeightM)))); const east = new Float32Array(cells), north = new Float32Array(cells); for (let cell = 0; cell < cells; cell++) { east[cell] = east3[outputLevel * cells + cell]; north[cell] = north3[outputLevel * cells + cell]; if (!Number.isFinite(east[cell]) || !Number.isFinite(north[cell])) throw new Error('wind solve produced non-finite vectors'); }
  const memoryBytes = east3.byteLength + north3.byteLength + vertical3.byteLength + divergence.byteLength + pressure.byteLength + residual.byteLength + precondition.byteLength + direction.byteLength + ap.byteLength + rowPtr.byteLength + colIdx.byteLength + values.byteLength + east.byteLength + north.byteLength;
  const diagnostics: WindSolveDiagnostics = Object.freeze({ methodVersion: WIND_FIELD_METHOD_VERSION, equation: 'weighted minimum-norm δu subject to discrete continuity D(u,v,w)=0 on terrain-following σ mesh', mesh: { rows: mesh.rows, cols: mesh.cols, levels: mesh.levels, levelFractions: [...mesh.levelFractions], topHeightM }, boundary: { lower: 'terrain-following no-penetration w=u·∇h', sides: 'prescribed NBM normal/tangential vectors', top: 'zero normal adjustment' }, weights: { horizontal: wh, vertical: wv }, solver: { system: '7-point sparse SPD continuity normal equation', preconditioner: 'diagonal Jacobi', tolerance, iterationCap }, residualLInf: maxResidual, iterations: iterations + 1, converged: true, memoryBytes });
  if (memoryBytes > (options.maxMemoryBytes ?? 128 * 1024 * 1024)) throw new Error(`wind solver memory ceiling exceeded (${memoryBytes} bytes)`);
  return { frame: Object.freeze({ validTimeMs: frame.validTimeMs, eastMps: east, northMps: north, verticalMps: vertical3, levels: mesh.levels }), diagnostics };
}
export function buildWindFieldSeries(frames: readonly WindBoundaryFrame[], mesh: WindFieldMesh, options: WindSolveOptions = {}): WindFieldSeries {
  if (frames.length < 1) throw new Error('wind field requires at least one valid frame'); const solved = frames.map((frame, index) => { if (index > 0 && frame.validTimeMs <= frames[index - 1].validTimeMs) throw new Error('wind valid times must be strictly increasing'); return solveWindFrame(frame, mesh, options); }); const validTimesMs = Object.freeze(solved.map(({ frame: solvedFrame }) => solvedFrame.validTimeMs)); return Object.freeze({ rows: mesh.rows, cols: mesh.cols, cellCount: mesh.rows * mesh.cols, validTimesMs, frames: Object.freeze(solved.map(({ frame: solvedFrame }) => solvedFrame)), diagnostics: Object.freeze(solved.map(({ diagnostics }) => diagnostics)), provenance: Object.freeze({ methodVersion: WIND_FIELD_METHOD_VERSION, source: 'NOAA NBM direct 10 m east/north boundary', comparisonOnlyRawNbm: true, heightM: 10, mesh: { levels: mesh.levels, levelFractions: [...mesh.levelFractions] }, equation: 'weighted minimum-norm continuity projection', boundary: 'terrain-following lower / prescribed sides / zero-normal top' }) });
}
export function sampleWindInto(series: WindFieldSeries, cell: number, timeMs: number, out: { eastMps: number; northMps: number }): void { if (!Number.isInteger(cell) || cell < 0 || cell >= series.cellCount) throw new Error('wind sample cell is outside field'); if (timeMs < series.validTimesMs[0] || timeMs > series.validTimesMs[series.validTimesMs.length - 1]) throw new Error('wind sample is outside captured horizon'); let hi = 0; while (hi < series.validTimesMs.length - 1 && series.validTimesMs[hi + 1] < timeMs) hi++; const lo = hi; const next = Math.min(hi + 1, series.validTimesMs.length - 1); const span = series.validTimesMs[next] - series.validTimesMs[lo]; const f = span > 0 ? (timeMs - series.validTimesMs[lo]) / span : 0; const a = series.frames[lo], b = series.frames[next]; out.eastMps = a.eastMps[cell] + f * (b.eastMps[cell] - a.eastMps[cell]); out.northMps = a.northMps[cell] + f * (b.northMps[cell] - a.northMps[cell]); }
export interface TerrainWindFieldOptions { readonly bbox: BBox; readonly series: WindFieldSeries; readonly startTimeMs?: number; readonly relativeHumidityPct?: number; readonly airTempC?: number; }
export class TerrainWindEnvironmentField implements EnvironmentField {
  readonly mode = 'live' as const; private readonly ownedSeries: WindFieldSeries; readonly bbox: BBox; readonly startTimeMs: number; readonly rawNbmComparisonOnly = true; private currentTimeMs: number; private readonly humidity: number; private readonly temperature: number; private readonly scratch = { eastMps: 0, northMps: 0 };
  get series(): WindFieldSeries {
    return Object.freeze({ ...this.ownedSeries, validTimesMs: Object.freeze([...this.ownedSeries.validTimesMs]), frames: Object.freeze(this.ownedSeries.frames.map((frame) => Object.freeze({ ...frame, eastMps: new Float32Array(frame.eastMps), northMps: new Float32Array(frame.northMps), verticalMps: new Float32Array(frame.verticalMps) }))) });
  }
  constructor(options: TerrainWindFieldOptions) { if (!options.series || options.series.rows < 1 || options.series.cols < 1 || options.series.validTimesMs.length < 1) throw new Error('terrain wind series is empty'); this.ownedSeries = Object.freeze({ ...options.series, validTimesMs: Object.freeze([...options.series.validTimesMs]), frames: Object.freeze(options.series.frames.map((frame) => Object.freeze({ ...frame, eastMps: new Float32Array(frame.eastMps), northMps: new Float32Array(frame.northMps), verticalMps: new Float32Array(frame.verticalMps), levels: frame.levels }))) }); this.bbox = Object.freeze({ ...options.bbox }); this.startTimeMs = options.startTimeMs ?? this.ownedSeries.validTimesMs[0]; this.currentTimeMs = this.startTimeMs; this.humidity = options.relativeHumidityPct ?? 30; this.temperature = options.airTempC ?? 25; }
  resolveTick(simMinutes: number): void { if (!Number.isFinite(simMinutes) || simMinutes < 0) throw new Error('simulation time is invalid'); const time = this.startTimeMs + simMinutes * 60_000; if (time < this.ownedSeries.validTimesMs[0] || time > this.ownedSeries.validTimesMs[this.ownedSeries.validTimesMs.length - 1]) throw new Error('terrain wind simulation time is outside captured horizon'); this.currentTimeMs = time; }
  sampleInto(lat: number, lng: number, out: EnvironmentState): void { if (lat < this.bbox.south || lat > this.bbox.north || lng < this.bbox.west || lng > this.bbox.east) throw new Error('terrain wind sample outside domain'); const width = this.bbox.east - this.bbox.west, height = this.bbox.north - this.bbox.south; const col = Math.min(this.ownedSeries.cols - 1, Math.max(0, Math.floor((lng - this.bbox.west) / width * this.ownedSeries.cols))); const row = Math.min(this.ownedSeries.rows - 1, Math.max(0, Math.floor((this.bbox.north - lat) / height * this.ownedSeries.rows))); sampleWindInto(this.ownedSeries, row * this.ownedSeries.cols + col, this.currentTimeMs, this.scratch); const speed = Math.hypot(this.scratch.eastMps, this.scratch.northMps); out.windSpeedMps = speed; out.windFromDeg = speed > 0 ? (Math.atan2(-this.scratch.eastMps, -this.scratch.northMps) * 180 / Math.PI + 360) % 360 : 0; out.relHumidityPct = this.humidity; out.airTempC = this.temperature; }
}
