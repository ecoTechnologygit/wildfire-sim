import type { SimGrid } from '../grid';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult, type PreparedRawArtifact } from './providers';
import { prepareWindFieldInWorker } from '../workers/windFieldWorker';
import { forestRaupachRoughness, nonforestRoughness, solveCharnock, WIND_FIELD_KAPPA, type NonforestClass, type WindBoundaryFrame, type WindFieldMesh, type WindFieldSeries, type WindSolveOptions } from './windField';

export interface WindFieldProviderInput {
  readonly series: WindFieldSeries;
  /** Optional trusted decoded boundary capture; when supplied fill solves through the dedicated worker. */
  readonly boundaryFrames?: readonly WindBoundaryFrame[];
  readonly mesh?: WindFieldMesh;
  readonly solveOptions?: WindSolveOptions;
  /** Production canopy inputs; all four are required for a boundary solve. */
  readonly canopyHeightM?: readonly number[];
  readonly lai?: readonly number[];
  readonly lifeformClass?: readonly (NonforestClass | 'forest' | 'water')[];
  readonly waterState?: readonly boolean[];
  readonly rawArtifacts: readonly PreparedRawArtifact[];
  readonly sourceUrl?: string;
  readonly sourceName?: string;
  readonly requestedAtMs?: number;
  readonly retrievedAtMs?: number;
  readonly coverage?: { readonly coveredCells: number; readonly totalCells: number; readonly percent: number };
  readonly onSolved?: (series: WindFieldSeries) => void;
}
export function preparedWindFieldProvider(input: WindFieldProviderInput, onStatus?: (detail: string) => void): LayerProvider {
  let prepared: PreparedProviderResult | null = null;
  let solvedSeries = input.series;
  const source = { name: input.sourceName ?? 'NOAA NBM direct boundary + WFIELD terrain diagnostic', mode: 'live' as const, url: input.sourceUrl, note: 'NBM native ~2.5 km boundary gradients; solved output diagnostic 10 m field, not a 30 m observation' };
  return {
    id: 'wind-field-wfield-1', source,
    async fill(grid: SimGrid): Promise<void> {
      if (input.boundaryFrames && input.mesh) {
        if (!input.canopyHeightM || !input.lai || !input.lifeformClass || !input.waterState) throw new Error('production wind solve requires complete roughness, water, canopy, and LAI inputs');
        if (input.canopyHeightM.length !== grid.size || input.lai.length !== grid.size || input.lifeformClass.length !== grid.size || input.waterState.length !== grid.size) throw new Error('wind canopy preparation requires complete LAI, canopy height, lifeform, and water-state arrays');
        if (input.mesh.rows * input.mesh.cols !== grid.size) throw new Error('wind roughness mesh does not match simulation grid');
        const z0M = new Float32Array(grid.size);
        const displacementM = new Float32Array(grid.size);
        const frictionVelocityMps = new Float32Array(grid.size);
        for (let i = 0; i < grid.size; i++) {
          const height = input.canopyHeightM[i], lai = input.lai[i], lifeform = input.lifeformClass[i], water = input.waterState[i];
          if (!Number.isFinite(height) || !Number.isFinite(lai) || typeof water !== 'boolean') throw new Error(`wind canopy input ${i} is invalid`);
          if (water) {
            if (lifeform !== 'water') throw new Error(`wind canopy water-state mismatch at ${i}`);
            const first = input.boundaryFrames[0];
            const source = Math.min(first.eastMps.length - 1, i);
            const charnock = solveCharnock(Math.hypot(first.eastMps[source], first.northMps[source]));
            z0M[i] = Math.max(charnock.z0M, 1e-6);
            displacementM[i] = 0;
            frictionVelocityMps[i] = charnock.frictionVelocityMps;
          } else {
            if (lifeform === 'water') throw new Error(`wind canopy water-state mismatch at ${i}`);
            const roughness = lifeform === 'forest' ? forestRaupachRoughness(height, lai) : nonforestRoughness(lifeform);
            z0M[i] = roughness.z0M;
            displacementM[i] = roughness.displacementM;
            const speed = Math.hypot(input.boundaryFrames[0].eastMps[Math.min(input.boundaryFrames[0].eastMps.length - 1, i)], input.boundaryFrames[0].northMps[Math.min(input.boundaryFrames[0].northMps.length - 1, i)]);
            const denominator = Math.log(Math.max(z0M[i] + 1e-9, 10 - displacementM[i]) / z0M[i]);
            frictionVelocityMps[i] = speed * WIND_FIELD_KAPPA / Math.max(denominator, 1e-9);
          }
          if (!Number.isFinite(z0M[i]) || !Number.isFinite(displacementM[i]) || !Number.isFinite(frictionVelocityMps[i])) throw new Error(`wind roughness output ${i} is invalid`);
        }
        onStatus?.('WFIELD worker preparing 3-D terrain-following projection…');
        const workerMesh: WindFieldMesh = { ...input.mesh, surface: { z0M, displacementM, frictionVelocityMps, source: 'forest-raupach' } };
        const workerResult = await prepareWindFieldInWorker(input.boundaryFrames, workerMesh, input.solveOptions);
        solvedSeries = workerResult.series;
        input.onSolved?.(solvedSeries);
        onStatus?.(`WFIELD worker complete · ${workerResult.elapsedMs.toFixed(1)} ms · peak ${workerResult.peakMemoryBytes} B`);
      }
      if (input.rawArtifacts.length === 0) throw new Error('wind provider requires trusted raw source artifacts');
      if (solvedSeries.rows !== grid.rows || solvedSeries.cols !== grid.cols || solvedSeries.cellCount !== grid.size) throw new Error('wind field coverage does not match simulation grid');
      if (solvedSeries.frames.length !== 25 || solvedSeries.validTimesMs.length !== 25) throw new Error('wind field requires all 25 validated frames');
      for (const frame of solvedSeries.frames) {
        if (frame.eastMps.length !== grid.size || frame.northMps.length !== grid.size || frame.verticalMps.length !== grid.size * frame.levels) throw new Error('wind frame coverage is incomplete');
        for (let i = 0; i < grid.size; i++) if (!Number.isFinite(frame.eastMps[i]) || !Number.isFinite(frame.northMps[i]) || frame.verticalMps.some((value) => !Number.isFinite(value))) throw new Error('wind frame contains non-finite values');
      }
      const requestedAtMs = input.requestedAtMs ?? Date.now();
      const retrievedAtMs = input.retrievedAtMs ?? requestedAtMs;
      if (retrievedAtMs < requestedAtMs) throw new Error('wind capture retrieval precedes request');
      const benchmark = solvedSeries.diagnostics[0];
      prepared = copyPreparedProviderResult({ providerId: 'noaa-nbm-direct-10m-wind+wfield-1', providerVersion: solvedSeries.provenance.methodVersion as string, source, requestedAtMs, retrievedAtMs, validTimesMs: solvedSeries.validTimesMs, coverage: input.coverage ?? { coveredCells: grid.size, totalCells: grid.size, percent: 100 }, resolution: { x: grid.cellSizeM, y: grid.cellSizeM, unit: 'simulation-cell' }, nodata: { count: 0, value: null }, configurationIdentity: JSON.stringify({ rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, methodVersion: solvedSeries.provenance.methodVersion, mesh: benchmark?.mesh, weights: benchmark?.weights }), rawArtifacts: input.rawArtifacts });
      onStatus?.(`WFIELD 3-D ready · ${solvedSeries.frames.length} frames · raw NBM comparison-only`);
    },
    prepared: () => prepared ? copyPreparedProviderResult(prepared) : null,
    takePrepared: () => { const result = prepared; prepared = null; return result; },
    releasePrepared: () => { prepared = null; },
  };
}
