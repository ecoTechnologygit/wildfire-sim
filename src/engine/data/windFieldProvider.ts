import type { SimGrid } from '../grid';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult, type PreparedRawArtifact } from './providers';
import { prepareWindFieldInWorker } from '../workers/windFieldWorker';
import { forestRaupachRoughness, nonforestRoughness, solveCharnock, type NonforestClass, type WindBoundaryFrame, type WindFieldMesh, type WindFieldSeries, type WindSolveOptions } from './windField';

export interface WindFieldProviderInput {
  readonly series: WindFieldSeries;
  /** Optional trusted decoded boundary capture; when supplied fill solves through the dedicated worker. */
  readonly boundaryFrames?: readonly WindBoundaryFrame[];
  readonly mesh?: WindFieldMesh;
  readonly solveOptions?: WindSolveOptions;
  /** Production canopy inputs; all four are consumed when supplied. */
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
}
/** Prepared-provider adapter; raw NBM remains comparison-only and publication is atomic. */
export function preparedWindFieldProvider(input: WindFieldProviderInput, onStatus?: (detail: string) => void): LayerProvider {
  let prepared: PreparedProviderResult | null = null;
  let solvedSeries = input.series;
  const source = { name: input.sourceName ?? 'NOAA NBM direct boundary + WFIELD terrain diagnostic', mode: 'live' as const, url: input.sourceUrl, note: 'NBM native ~2.5 km boundary gradients; solved output diagnostic 10 m field, not a 30 m observation' };
  return {
    id: 'wind-field-wfield-1', source,
    async fill(grid: SimGrid): Promise<void> {
      if (input.boundaryFrames && input.mesh) {
        onStatus?.('WFIELD worker preparing 3-D terrain-following projection…');
        const workerResult = await prepareWindFieldInWorker(input.boundaryFrames, input.mesh, input.solveOptions);
        solvedSeries = workerResult.series;
        onStatus?.(`WFIELD worker complete · ${workerResult.elapsedMs.toFixed(1)} ms · peak ${workerResult.peakMemoryBytes} B`);
      }
      const hasCanopyInputs = input.canopyHeightM !== undefined || input.lai !== undefined || input.lifeformClass !== undefined || input.waterState !== undefined;
      if (hasCanopyInputs) {
        if (!input.canopyHeightM || !input.lai || !input.lifeformClass || !input.waterState || input.canopyHeightM.length !== grid.size || input.lai.length !== grid.size || input.lifeformClass.length !== grid.size || input.waterState.length !== grid.size) throw new Error('wind canopy preparation requires complete LAI, canopy height, lifeform, and water-state arrays');
        for (let i = 0; i < grid.size; i++) {
          const height = input.canopyHeightM[i], lai = input.lai[i], lifeform = input.lifeformClass[i], water = input.waterState[i];
          if (!Number.isFinite(height) || !Number.isFinite(lai) || typeof water !== 'boolean') throw new Error(`wind canopy input ${i} is invalid`);
          if (water) solveCharnock(Math.hypot(solvedSeries.frames[0].eastMps[i], solvedSeries.frames[0].northMps[i]));
          else if (lifeform === 'forest') forestRaupachRoughness(height, lai);
          else if (lifeform === 'water') throw new Error(`wind canopy water-state mismatch at ${i}`);
          else nonforestRoughness(lifeform);
        }
      }
      if (solvedSeries.rows !== grid.rows || solvedSeries.cols !== grid.cols || solvedSeries.cellCount !== grid.size) throw new Error('wind field coverage does not match simulation grid');
      if (solvedSeries.frames.length !== 25 || solvedSeries.validTimesMs.length !== 25) throw new Error('wind field requires all 25 validated frames');
      for (const frame of solvedSeries.frames) { if (frame.eastMps.length !== grid.size || frame.northMps.length !== grid.size || frame.verticalMps.length !== grid.size * frame.levels) throw new Error('wind frame coverage is incomplete'); for (let i = 0; i < grid.size; i++) if (!Number.isFinite(frame.eastMps[i]) || !Number.isFinite(frame.northMps[i])) throw new Error('wind frame contains non-finite values'); }
      const requestedAtMs = input.requestedAtMs ?? Date.now(); const retrievedAtMs = input.retrievedAtMs ?? requestedAtMs; if (retrievedAtMs < requestedAtMs) throw new Error('wind capture retrieval precedes request');
      const benchmark = solvedSeries.diagnostics[0];
      prepared = copyPreparedProviderResult({ providerId: 'noaa-nbm-direct-10m-wind+wfield-1', providerVersion: solvedSeries.provenance.methodVersion as string, source, requestedAtMs, retrievedAtMs, validTimesMs: solvedSeries.validTimesMs, coverage: input.coverage ?? { coveredCells: grid.size, totalCells: grid.size, percent: 100 }, resolution: { x: grid.cellSizeM, y: grid.cellSizeM, unit: 'simulation-cell' }, nodata: { count: 0, value: null }, configurationIdentity: JSON.stringify({ rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, methodVersion: solvedSeries.provenance.methodVersion, mesh: benchmark?.mesh, weights: benchmark?.weights }), rawArtifacts: input.rawArtifacts });
      onStatus?.(`WFIELD 3-D ready · ${solvedSeries.frames.length} frames · raw NBM comparison-only`);
    },
    prepared: () => prepared ? copyPreparedProviderResult(prepared) : null,
    takePrepared: () => { const result = prepared; prepared = null; return result; },
    releasePrepared: () => { prepared = null; },
  };
}
