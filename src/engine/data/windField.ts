import type { BBox, EnvironmentField, EnvironmentState } from '../types';

export const WIND_FIELD_DISCLOSURE = 'NBM ~2.5 KM SYNOPTIC BOUNDARY · DIAGNOSTIC SOLVED 10 M FIELD · NOT A 30 M OBSERVATION/FORECAST · MASS-CONSISTENT, NOT CFD/EDDY ACCURATE' as const;
export const WIND_FIELD_METHOD_VERSION = 'WFIELD-1.1-SHERMAN-FORTHOFER-3D';
export const WIND_FIELD_KAPPA = 0.4;
export const CHARNOCK_ALPHA = 0.018;
export const CHARNOCK_GRAVITY = 9.80665;
export const CHARNOCK_KINEMATIC_VISCOSITY = 1.5e-5;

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
export type WindSurfaceSource = 'forest-raupach' | 'nonforest-class' | 'water-charnock';
export interface WindSurfaceProperties {
  readonly z0M: Float32Array;
  readonly displacementM: Float32Array;
  readonly frictionVelocityMps: Float32Array;
  /** Per-cell derivation label; z0M may be exactly 0 only for zero-wind water-charnock cells. */
  readonly sources: readonly WindSurfaceSource[];
}
export interface WindOutputLevel {
  readonly lower: number;
  readonly upper: number;
  readonly fraction: number;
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
  /** Validated surface-layer properties consumed by the solve. */
  readonly surface?: WindSurfaceProperties;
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

/**
 * Raupach (1994) canopy displacement/roughness as implemented by Floors et al.
 * (WES, Eq. 5–8): a = √(2·c_d1·λ), b = (1 − exp(−a))/a, d/h = 1 − b,
 * γ = u_star/U_h = min(√(C_S + C_R·λ), γ_max), z0/h = b·exp(−κ/γ − Ψ_h).
 * λ is the frontal area index, taken as LAI/2 (lambdaFactor = 0.5).
 */
export const RAUPACH_CD1 = 7.5;
export const RAUPACH_CS = 0.003;
export const RAUPACH_CR = 0.3;
export const RAUPACH_GAMMA_MAX = 0.3;
export const RAUPACH_PSI_H = 0.193;
export interface RaupachRoughnessResult { readonly z0M: number; readonly displacementM: number; readonly lambda: number; readonly gamma: number; readonly method: string; readonly constants: { readonly cd1: number; readonly cs: number; readonly cr: number; readonly gammaMax: number; readonly psiH: number; readonly lambdaFactor: number; readonly kappa: number }; readonly reference: { readonly primary: string; readonly derived: string }; }
export function forestRaupachRoughness(canopyHeightM: number, lai: number, constants: { readonly lambdaFactor?: number } = {}): RaupachRoughnessResult {
  assertFinite(canopyHeightM, 'canopy height'); assertFinite(lai, 'LAI');
  if (!(canopyHeightM > 0 && canopyHeightM <= 100) || !(lai > 0 && lai <= 12)) throw new Error('forest height/LAI outside Raupach validity bounds');
  const lambdaFactor = constants.lambdaFactor ?? 0.5;
  if (!(lambdaFactor > 0 && lambdaFactor <= 2)) throw new Error('Raupach frontal-area factor outside validity bounds');
  const lambda = lambdaFactor * lai;
  const a = Math.sqrt(2 * RAUPACH_CD1 * lambda);
  const b = (1 - Math.exp(-a)) / a;
  const displacementM = canopyHeightM * (1 - b);
  const gamma = Math.min(Math.sqrt(RAUPACH_CS + RAUPACH_CR * lambda), RAUPACH_GAMMA_MAX);
  const z0M = canopyHeightM * b * Math.exp(-WIND_FIELD_KAPPA / gamma - RAUPACH_PSI_H);
  if (!(z0M > 0) || !Number.isFinite(z0M) || displacementM < 0 || displacementM >= canopyHeightM) throw new Error('Raupach roughness is non-finite');
  return { z0M, displacementM, lambda, gamma, method: 'Raupach1994-Floors-WES-Eq5-8', constants: { cd1: RAUPACH_CD1, cs: RAUPACH_CS, cr: RAUPACH_CR, gammaMax: RAUPACH_GAMMA_MAX, psiH: RAUPACH_PSI_H, lambdaFactor, kappa: WIND_FIELD_KAPPA }, reference: { primary: 'Raupach 1994 (BLM 71) drag-partition displacement/roughness', derived: 'Floors et al. WES Eq. 5–8 implementation' } };
}
export type NonforestClass = 'shrub' | 'grass' | 'crop' | 'urban' | 'snow' | 'bare';
const NONFOREST_Z0_M: Readonly<Record<NonforestClass, number>> = Object.freeze({ shrub: 0.05, grass: 0.03, crop: 0.1, urban: 1, snow: 0.001, bare: 0.01 });
export const NONFOREST_ROUGHNESS_VERSION = 'Floors2021-nonforest-v1';
export function nonforestRoughness(kind: NonforestClass): { readonly z0M: number; readonly displacementM: 0; readonly version: string; readonly reference: string } { const z0M = NONFOREST_Z0_M[kind]; if (!(z0M > 0)) throw new Error(`unmapped nonforest class ${String(kind)}`); return { z0M, displacementM: 0, version: NONFOREST_ROUGHNESS_VERSION, reference: 'Floors et al. 2021 (WES 6:1379) nonforest roughness table' }; }
export interface CharnockResult { readonly frictionVelocityMps: number; readonly z0M: number; readonly iterations: number; readonly converged: boolean; readonly method: string; }
/** Neutral ocean/inland-water Charnock relation; inland use is explicitly an approximation. */
export function solveCharnock(speed10Mps: number, options: { readonly tolerance?: number; readonly maxIterations?: number } = {}): CharnockResult {
  assertFinite(speed10Mps, 'water wind'); if (speed10Mps < 0) throw new Error('water wind cannot be negative'); if (speed10Mps === 0) return { frictionVelocityMps: 0, z0M: 0, iterations: 0, converged: true, method: 'Charnock-1955-inland-water-approximation' };
  const tolerance = options.tolerance ?? 1e-10; const maxIterations = options.maxIterations ?? 64; let uStar = Math.max(1e-6, speed10Mps * 0.04);
  for (let iteration = 1; iteration <= maxIterations; iteration++) { const z0 = CHARNOCK_ALPHA * uStar * uStar / CHARNOCK_GRAVITY + 0.11 * CHARNOCK_KINEMATIC_VISCOSITY / uStar; if (!(z0 > 0 && z0 < 10) || !Number.isFinite(z0)) throw new Error('Charnock roughness is non-finite'); const next = speed10Mps * WIND_FIELD_KAPPA / Math.log(10 / z0); if (!(next > 0) || !Number.isFinite(next)) throw new Error('Charnock iteration diverged'); if (Math.abs(next - uStar) <= tolerance * Math.max(1, uStar)) return { frictionVelocityMps: next, z0M: CHARNOCK_ALPHA * next * next / CHARNOCK_GRAVITY + 0.11 * CHARNOCK_KINEMATIC_VISCOSITY / next, iterations: iteration, converged: true, method: 'Charnock-1955-inland-water-approximation' }; uStar = 0.5 * (uStar + next); }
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
  assertBoundary(frame);
  const topHeightM = checkMesh(mesh);
  const cells = mesh.rows * mesh.cols;
  const n = cells * mesh.levels;
  const iterationCap = options.iterations ?? 120;
  const tolerance = options.tolerance ?? 1e-5;
  const wh = options.horizontalWeight ?? 1;
  const wv = options.verticalWeight ?? 0.25;
  if (!Number.isSafeInteger(iterationCap) || iterationCap < 1 || !(tolerance > 0) || !(wh > 0) || !(wv > 0)) throw new Error('solver options are invalid');
  if (options.maxMemoryBytes !== undefined && (!Number.isSafeInteger(options.maxMemoryBytes) || options.maxMemoryBytes <= 0 || options.maxMemoryBytes > 128 * 1024 * 1024)) throw new Error('wind solver memory ceiling must be between 1 byte and 128 MiB');
  const estimatedBytes = 156 * n + 4;
  const memoryCeiling = Math.min(options.maxMemoryBytes ?? 128 * 1024 * 1024, 128 * 1024 * 1024);
  if (estimatedBytes > memoryCeiling) throw new Error(`wind solver allocation exceeds 128 MiB (${estimatedBytes} bytes)`);
  const surface = mesh.surface;
  if (surface && (surface.z0M.length !== cells || surface.displacementM.length !== cells || surface.frictionVelocityMps.length !== cells || surface.sources.length !== cells)) throw new Error('wind surface arrays do not match mesh');
  if (surface) for (let cell = 0; cell < cells; cell++) {
    assertFinite(surface.z0M[cell], 'surface roughness');
    assertFinite(surface.displacementM[cell], 'surface displacement');
    assertFinite(surface.frictionVelocityMps[cell], 'surface friction velocity');
    const label = surface.sources[cell];
    if (label !== 'forest-raupach' && label !== 'nonforest-class' && label !== 'water-charnock') throw new Error(`wind surface source label ${String(label)} is invalid`);
    /** Zero-wind water is the only legitimate z0=0 state (Charnock has no wave roughness without stress); it is explicit, never a 1e-6 clamp. */
    const zeroWindWater = label === 'water-charnock' && surface.z0M[cell] === 0 && surface.frictionVelocityMps[cell] === 0;
    if ((!(surface.z0M[cell] > 0) && !zeroWindWater) || surface.displacementM[cell] < 0 || surface.displacementM[cell] >= topHeightM || surface.frictionVelocityMps[cell] < 0) throw new Error('wind surface properties are invalid');
  }
  const east3 = new Float32Array(n), north3 = new Float32Array(n), vertical3 = new Float32Array(n);
  const divergence = new Float64Array(n), pressure = new Float64Array(n), residual = new Float64Array(n), precondition = new Float64Array(n);
  const nnz = n * 7;
  const rowPtr = new Int32Array(n + 1), colIdx = new Int32Array(nnz), values = new Float64Array(nnz);
  let cursor = 0;
  const idx = (level: number, row: number, col: number): number => level * cells + row * mesh.cols + col;
  const sigmaSpacing = (level: number): number => mesh.levelFractions[level] * topHeightM;
  const dx = mesh.cellSizeM;
  const dzAt = (level: number): number => {
    const lower = Math.max(0, level - 1);
    const upper = Math.min(mesh.levels - 1, level + 1);
    return Math.max(1e-9, (sigmaSpacing(upper) - sigmaSpacing(lower)) / (upper - lower));
  };
  const terrainSlope = (row: number, col: number): [number, number] => {
    const center = row * mesh.cols + col;
    const sx = col === 0 || col === mesh.cols - 1 ? 0 : (mesh.terrainM[center + 1] - mesh.terrainM[center - 1]) / (2 * mesh.cellSizeM);
    const sy = row === 0 || row === mesh.rows - 1 ? 0 : (mesh.terrainM[center + mesh.cols] - mesh.terrainM[center - mesh.cols]) / (2 * mesh.cellSizeM);
    return [sx, sy];
  };
  for (let level = 0; level < mesh.levels; level++) for (let row = 0; row < mesh.rows; row++) for (let col = 0; col < mesh.cols; col++) {
    const cell = row * mesh.cols + col;
    const i = idx(level, row, col);
    const [boundaryEast, boundaryNorth] = bilinearBoundary(frame, row, col, mesh.rows, mesh.cols);
    const sigma = mesh.levelFractions[level];
    let east = boundaryEast;
    let north = boundaryNorth;
    if (surface) {
      const z0 = surface.z0M[cell];
      const displacement = surface.displacementM[cell];
      const uStar = surface.frictionVelocityMps[cell];
      const z = sigma * topHeightM;
      if (z0 === 0 || z <= displacement + z0) { east = 0; north = 0; }
      else {
        const referenceLog = Math.log(Math.max(z0 + 1e-9, 10 - displacement) / z0);
        const levelLog = Math.log((z - displacement) / z0);
        const speed = uStar / WIND_FIELD_KAPPA * levelLog;
        const boundarySpeed = Math.hypot(boundaryEast, boundaryNorth);
        const targetSpeed = uStar > 0 ? speed : boundarySpeed * (levelLog / Math.max(referenceLog, 1e-9));
        const scale = boundarySpeed > 1e-9 ? targetSpeed / boundarySpeed : 0;
        east = boundaryEast * scale;
        north = boundaryNorth * scale;
      }
    }
    east3[i] = east;
    north3[i] = north;
    const [slopeX, slopeY] = terrainSlope(row, col);
    const slopeNormal = east * slopeX + north * slopeY;
    vertical3[i] = level === 0 ? slopeNormal : level === mesh.levels - 1 ? 0 : (1 - sigma) * slopeNormal;
    assertFinite(east3[i], 'wind east');
    assertFinite(north3[i], 'wind north');
    assertFinite(vertical3[i], 'terrain-following vertical wind');
  }
  for (let level = 0; level < mesh.levels; level++) for (let row = 0; row < mesh.rows; row++) for (let col = 0; col < mesh.cols; col++) {
    const i = idx(level, row, col);
    rowPtr[i] = cursor;
    const boundary = level === 0 || level === mesh.levels - 1 || row === 0 || row === mesh.rows - 1 || col === 0 || col === mesh.cols - 1;
    if (boundary) { colIdx[cursor] = i; values[cursor++] = 1; precondition[i] = 1; }
    else {
      const invDx2 = wh / (dx * dx);
      const invDz2 = wv / (dzAt(level) ** 2);
      const diagonal = 4 * invDx2 + 2 * invDz2;
      colIdx[cursor] = i; values[cursor++] = diagonal;
      for (const [dl, dr, dc, value] of [[0, -1, 0, -invDx2], [0, 1, 0, -invDx2], [0, 0, -1, -invDx2], [0, 0, 1, -invDx2], [-1, 0, 0, -invDz2], [1, 0, 0, -invDz2]] as const) { colIdx[cursor] = idx(level + dl, row + dr, col + dc); values[cursor++] = value; }
      precondition[i] = diagonal;
    }
    while (cursor < rowPtr[i] + 7) { colIdx[cursor] = i; values[cursor++] = 0; }
  }
  rowPtr[n] = cursor;
  const divAt = (level: number, row: number, col: number): number => {
    if (level === 0 || level === mesh.levels - 1 || row === 0 || row === mesh.rows - 1 || col === 0 || col === mesh.cols - 1) return 0;
    const dz = dzAt(level);
    const [slopeX, slopeY] = terrainSlope(row, col);
    const duDz = (east3[idx(level + 1, row, col)] - east3[idx(level - 1, row, col)]) / (2 * dz);
    const dvDz = (north3[idx(level + 1, row, col)] - north3[idx(level - 1, row, col)]) / (2 * dz);
    const horizontal = (east3[idx(level, row, col + 1)] - east3[idx(level, row, col - 1)]) / (2 * dx)
      + (north3[idx(level, row + 1, col)] - north3[idx(level, row - 1, col)]) / (2 * dx);
    const vertical = (vertical3[idx(level + 1, row, col)] - vertical3[idx(level - 1, row, col)]) / (2 * dz);
    const metric = horizontal - (1 - mesh.levelFractions[level]) * (slopeX * duDz + slopeY * dvDz) + vertical / topHeightM;
    assertFinite(metric, `wind divergence ${level}/${row}/${col}`);
    return metric;
  };
  for (let level = 0; level < mesh.levels; level++) for (let row = 0; row < mesh.rows; row++) for (let col = 0; col < mesh.cols; col++) divergence[idx(level, row, col)] = divAt(level, row, col);
  const multiply = (input: Float64Array, output: Float64Array) => { for (let i = 0; i < n; i++) { let sum = 0; for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) sum += values[p] * input[colIdx[p]]; output[i] = sum; } };
  const direction = new Float64Array(n), ap = new Float64Array(n);
  for (let i = 0; i < n; i++) { residual[i] = divergence[i]; direction[i] = residual[i] / precondition[i]; }
  let rr = 0; let maxResidual = 0;
  for (let i = 0; i < n; i++) { rr += residual[i] * direction[i]; maxResidual = Math.max(maxResidual, Math.abs(residual[i])); }
  let iterations = 0;
  for (; iterations < iterationCap && maxResidual > tolerance; iterations++) {
    multiply(direction, ap);
    let denom = 0; for (let i = 0; i < n; i++) denom += direction[i] * ap[i];
    if (!(denom > 0) || !Number.isFinite(denom)) throw new Error('wind sparse solve encountered singular system');
    const alpha = rr / denom;
    for (let i = 0; i < n; i++) { pressure[i] += alpha * direction[i]; residual[i] -= alpha * ap[i]; }
    maxResidual = 0; for (let i = 0; i < n; i++) maxResidual = Math.max(maxResidual, Math.abs(residual[i]));
    if (maxResidual <= tolerance) break;
    let nextRr = 0; for (let i = 0; i < n; i++) nextRr += residual[i] * (residual[i] / precondition[i]);
    const beta = nextRr / rr;
    for (let i = 0; i < n; i++) direction[i] = residual[i] / precondition[i] + beta * direction[i];
    rr = nextRr;
  }
  if (!Number.isFinite(maxResidual) || maxResidual > tolerance) throw new Error(`wind solve failed to converge: residual ${maxResidual} after ${iterations} iterations (cap ${iterationCap})`);
  for (let level = 1; level < mesh.levels - 1; level++) for (let row = 1; row < mesh.rows - 1; row++) for (let col = 1; col < mesh.cols - 1; col++) {
    const i = idx(level, row, col);
    const dz = dzAt(level);
    east3[i] -= (pressure[idx(level, row, col + 1)] - pressure[idx(level, row, col - 1)]) / (2 * dx * wh);
    north3[i] -= (pressure[idx(level, row + 1, col)] - pressure[idx(level, row - 1, col)]) / (2 * dx * wh);
    vertical3[i] -= (pressure[idx(level + 1, row, col)] - pressure[idx(level - 1, row, col)]) / (2 * dz * wv);
  }
  const targetSigma = Math.min(1, 10 / topHeightM);
  let upper = mesh.levelFractions.findIndex((fraction) => fraction >= targetSigma);
  if (upper < 0) upper = mesh.levels - 1;
  const lower = Math.max(0, upper - 1);
  const span = mesh.levelFractions[upper] - mesh.levelFractions[lower];
  const interpolation = span > 0 ? (targetSigma - mesh.levelFractions[lower]) / span : 0;
  const east = new Float32Array(cells), north = new Float32Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    east[cell] = east3[lower * cells + cell] + interpolation * (east3[upper * cells + cell] - east3[lower * cells + cell]);
    north[cell] = north3[lower * cells + cell] + interpolation * (north3[upper * cells + cell] - north3[lower * cells + cell]);
    if (!Number.isFinite(east[cell]) || !Number.isFinite(north[cell])) throw new Error('wind solve produced non-finite vectors');
  }
  const memoryBytes = east3.byteLength + north3.byteLength + vertical3.byteLength + divergence.byteLength + pressure.byteLength + residual.byteLength + precondition.byteLength + direction.byteLength + ap.byteLength + rowPtr.byteLength + colIdx.byteLength + values.byteLength + east.byteLength + north.byteLength;
  if (memoryBytes > memoryCeiling) throw new Error(`wind solver memory ceiling exceeded (${memoryBytes} bytes)`);
  const diagnostics: WindSolveDiagnostics = Object.freeze({
    methodVersion: WIND_FIELD_METHOD_VERSION,
    equation: 'weighted minimum-norm δu subject to discrete continuity D(u,v,w)=0 on terrain-following σ mesh with Jacobian metrics',
    mesh: { rows: mesh.rows, cols: mesh.cols, levels: mesh.levels, levelFractions: [...mesh.levelFractions], topHeightM },
    boundary: { lower: 'terrain-following no-penetration w=u·∇h', sides: 'prescribed NBM normal/tangential vectors', top: 'zero normal adjustment' },
    weights: { horizontal: wh, vertical: wv },
    solver: { system: '7-point sparse SPD continuity normal equation', preconditioner: 'diagonal Jacobi', tolerance, iterationCap },
    residualLInf: maxResidual, iterations: iterations + 1, converged: true, memoryBytes,
  });
  return { frame: Object.freeze({ validTimeMs: frame.validTimeMs, eastMps: east, northMps: north, verticalMps: vertical3, levels: mesh.levels }), diagnostics };
}
export interface WindSeriesBuildExtras {
  /** Per-frame surface properties (friction velocity/Charnock derive from each frame, never frame 0 alone). */
  readonly surfaces?: readonly WindSurfaceProperties[];
  /** Structured validated-capture metadata merged into series provenance for manifest binding. */
  readonly sourceProvenance?: Readonly<Record<string, unknown>>;
}
export function buildWindFieldSeries(frames: readonly WindBoundaryFrame[], mesh: WindFieldMesh, options: WindSolveOptions = {}, extras: WindSeriesBuildExtras = {}): WindFieldSeries {
  if (frames.length < 1) throw new Error('wind field requires at least one valid frame');
  if (extras.surfaces && extras.surfaces.length !== frames.length) throw new Error('per-frame wind surfaces must match frame count');
  const solved = frames.map((frame, index) => {
    if (index > 0 && frame.validTimeMs <= frames[index - 1].validTimeMs) throw new Error('wind valid times must be strictly increasing');
    return solveWindFrame(frame, extras.surfaces ? { ...mesh, surface: extras.surfaces[index] } : mesh, options);
  });
  const validTimesMs = Object.freeze(solved.map(({ frame: solvedFrame }) => solvedFrame.validTimeMs));
  return Object.freeze({ rows: mesh.rows, cols: mesh.cols, cellCount: mesh.rows * mesh.cols, validTimesMs, frames: Object.freeze(solved.map(({ frame: solvedFrame }) => solvedFrame)), diagnostics: Object.freeze(solved.map(({ diagnostics }) => diagnostics)), provenance: Object.freeze({ ...(extras.sourceProvenance ?? {}), methodVersion: WIND_FIELD_METHOD_VERSION, source: 'NOAA NBM direct 10 m east/north boundary', comparisonOnlyRawNbm: true, heightM: 10, mesh: { levels: mesh.levels, levelFractions: [...mesh.levelFractions] }, equation: 'weighted minimum-norm continuity projection', boundary: 'terrain-following lower / prescribed sides / zero-normal top' }) });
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
