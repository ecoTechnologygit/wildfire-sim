import type { SimGrid } from '../grid';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult, type PreparedRawArtifact } from './providers';
import { prepareWindFieldInWorker, type WindWorkerResourceBudget } from '../workers/windFieldWorker';
import { forestRaupachRoughness, nonforestRoughness, solveCharnock, WIND_FIELD_KAPPA, type NonforestClass, type WindFieldMesh, type WindFieldSeries, type WindSolveOptions, type WindSurfaceProperties, type WindSurfaceSource } from './windField';
import { mapNbmFrameToBoundary, validateNbmCapture } from './nbmGrib';
import { containingLaiSourceCell, validateModisLaiImport } from './modisLai';
import { containingCanopyCell, validateLf2022CanopyHeight } from './landfireCanopyHeight';

export const WIND_FIELD_PROVIDER_ID = 'noaa-nbm-direct-10m-wind+wfield-1';
export type TerrainWindLifeform = NonforestClass | 'forest' | 'water';
/**
 * Production preparation inputs: raw trusted-decoder captures that fill() runs
 * through validateNbmCapture / validateModisLaiImport / validateLf2022CanopyHeight
 * before anything is solved. Bare WindBoundaryFrame arrays are not accepted.
 */
export interface TerrainWindCaptureInputs {
  readonly nbm: Parameters<typeof validateNbmCapture>[0];
  readonly lai: Parameters<typeof validateModisLaiImport>[0];
  readonly canopyHeight: Parameters<typeof validateLf2022CanopyHeight>[0];
  readonly lifeformClass: readonly TerrainWindLifeform[];
  readonly waterState: readonly boolean[];
}
export interface WindFieldProviderInput {
  readonly series: WindFieldSeries;
  /** Production capture; when supplied fill validates every source and solves through the dedicated worker. */
  readonly capture?: TerrainWindCaptureInputs;
  readonly mesh?: WindFieldMesh;
  /** Worker budget stays capped at the hard 128 MiB ceiling inside the worker. */
  readonly solveOptions?: WindSolveOptions & { readonly budget?: Partial<WindWorkerResourceBudget> };
  /** Replay-only stored provenance; a production capture derives its raw artifacts from the validated captures instead. */
  readonly rawArtifacts?: readonly PreparedRawArtifact[];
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
  let capturedRawArtifacts: readonly PreparedRawArtifact[] | null = null;
  const source = { name: input.sourceName ?? 'NOAA NBM direct boundary + WFIELD terrain diagnostic', mode: 'live' as const, url: input.sourceUrl, note: 'NBM native ~2.5 km boundary gradients; solved output diagnostic 10 m field, not a 30 m observation' };
  return {
    id: 'wind-field-wfield-1', source,
    async fill(grid: SimGrid): Promise<void> {
      if (input.capture) {
        const capture = input.capture;
        if (!input.mesh) throw new Error('production wind solve requires a terrain-following mesh');
        if (input.mesh.rows !== grid.rows || input.mesh.cols !== grid.cols) throw new Error('wind roughness mesh does not match simulation grid');
        if (capture.lifeformClass.length !== grid.size || capture.waterState.length !== grid.size) throw new Error('wind preparation requires complete lifeform and water-state arrays');
        onStatus?.('Validating NBM/MODIS/LF2022 captures fail-closed…');
        const nbm = await validateNbmCapture(capture.nbm);
        if (nbm.bbox.west !== grid.bbox.west || nbm.bbox.east !== grid.bbox.east || nbm.bbox.south !== grid.bbox.south || nbm.bbox.north !== grid.bbox.north) throw new Error('validated NBM capture bbox does not match simulation grid');
        const lai = await validateModisLaiImport({ ...capture.lai, targetBbox: grid.bbox });
        const canopy = await validateLf2022CanopyHeight({ ...capture.canopyHeight, targetBbox: grid.bbox });
        /** Geographic bbox/halo mapping onto the mesh boundary — never full-array index scaling. */
        const boundaryFrames = nbm.frames.map((frame) => mapNbmFrameToBoundary(frame, input.mesh!.rows, input.mesh!.cols, { bbox: nbm.bbox, haloCells: nbm.haloCells }));
        const z0Static = new Float32Array(grid.size);
        const displacementM = new Float32Array(grid.size);
        const sources: WindSurfaceSource[] = new Array<WindSurfaceSource>(grid.size);
        const consumedCellIds = new Set<string>();
        for (let i = 0; i < grid.size; i++) {
          const lifeform = capture.lifeformClass[i];
          const water = capture.waterState[i];
          if (typeof water !== 'boolean') throw new Error(`wind water-state ${i} is invalid`);
          if (water !== (lifeform === 'water')) throw new Error(`wind lifeform/water-state mismatch at ${i}`);
          if (lifeform === 'water') { sources[i] = 'water-charnock'; displacementM[i] = 0; z0Static[i] = 0; continue; }
          if (lifeform === 'forest') {
            const row = Math.floor(i / grid.cols), col = i % grid.cols;
            const lat = grid.bbox.north - (row + 0.5) * (grid.bbox.north - grid.bbox.south) / grid.rows;
            const lng = grid.bbox.west + (col + 0.5) * (grid.bbox.east - grid.bbox.west) / grid.cols;
            const canopyCell = containingCanopyCell(canopy, lat, lng);
            const laiCell = containingLaiSourceCell(lai, lat, lng);
            const roughness = forestRaupachRoughness(canopyCell.heightM, laiCell.lai);
            z0Static[i] = roughness.z0M;
            displacementM[i] = roughness.displacementM;
            sources[i] = 'forest-raupach';
            consumedCellIds.add(laiCell.id);
            consumedCellIds.add(canopyCell.id);
          } else {
            const roughness = nonforestRoughness(lifeform);
            z0Static[i] = roughness.z0M;
            displacementM[i] = roughness.displacementM;
            sources[i] = 'nonforest-class';
          }
        }
        /** Per-frame surface properties: friction velocity and Charnock water roughness derive from each frame's own boundary wind, never frame 0 alone. */
        const surfaces: WindSurfaceProperties[] = boundaryFrames.map((frame) => {
          const z0M = new Float32Array(z0Static);
          const frictionVelocityMps = new Float32Array(grid.size);
          for (let i = 0; i < grid.size; i++) {
            const speed = Math.hypot(frame.eastMps[i], frame.northMps[i]);
            if (sources[i] === 'water-charnock') {
              const charnock = solveCharnock(speed);
              /** Zero-wind water yields explicit z0=0 (Charnock has no wave roughness without stress); no 1e-6 clamp. */
              z0M[i] = charnock.z0M;
              frictionVelocityMps[i] = charnock.frictionVelocityMps;
            } else {
              const denominator = Math.log(Math.max(z0M[i] + 1e-9, 10 - displacementM[i]) / z0M[i]);
              frictionVelocityMps[i] = speed * WIND_FIELD_KAPPA / Math.max(denominator, 1e-9);
            }
            if (!Number.isFinite(z0M[i]) || !Number.isFinite(frictionVelocityMps[i])) throw new Error(`wind roughness output ${i} is invalid`);
          }
          return { z0M, displacementM, frictionVelocityMps, sources };
        });
        const sourceProvenance = {
          sourceMetadata: {
            nbm: { grid: nbm.sourceGrid.name, resolutionM: nbm.sourceGrid.resolutionM, rows: nbm.sourceGrid.rows, cols: nbm.sourceGrid.cols, west: nbm.sourceGrid.west, south: nbm.sourceGrid.south, east: nbm.sourceGrid.east, north: nbm.sourceGrid.north, scanOrder: nbm.sourceGrid.scanOrder ?? 'west-to-east,north-to-south', cycleTimeMs: nbm.cycleTimeMs, haloCells: nbm.haloCells, frames: nbm.frames.map((frame) => ({ leadHours: frame.identity.leadHours, validTimeMs: frame.identity.validTimeMs, sha256: frame.sha256, byteLength: frame.byteLength })) },
            lai: { collection: lai.metadata.collection, version: lai.metadata.version, granuleIds: [...lai.metadata.granuleIds], appEearsTaskId: lai.metadata.appEearsTaskId, compositeStartMs: lai.metadata.compositeStartMs, compositeEndMs: lai.metadata.compositeEndMs, rawSha256: lai.rawSha256, qaGoodCells: lai.qa.length, width: lai.metadata.width, height: lai.metadata.height, west: lai.metadata.west, south: lai.metadata.south, east: lai.metadata.east, north: lai.metadata.north },
            canopyHeight: { dataset: canopy.metadata.dataset, earthdataProduct: canopy.metadata.earthdataProduct, sourceUrl: canopy.metadata.sourceUrl, rawSha256: canopy.rawSha256, width: canopy.metadata.width, height: canopy.metadata.height, west: canopy.metadata.west, south: canopy.metadata.south, east: canopy.metadata.east, north: canopy.metadata.north, units: canopy.metadata.units },
          },
          sourceCellIdentities: [...consumedCellIds].sort(),
          mapping: { method: 'geographic-bilinear-cell-center', bbox: { ...grid.bbox }, haloCells: nbm.haloCells, source: { rows: nbm.sourceGrid.rows, cols: nbm.sourceGrid.cols }, target: { rows: input.mesh.rows, cols: input.mesh.cols } },
        };
        onStatus?.('WFIELD worker preparing 3-D terrain-following projection…');
        const workerResult = await prepareWindFieldInWorker(boundaryFrames, input.mesh, { ...input.solveOptions, surfaces, sourceProvenance });
        solvedSeries = workerResult.series;
        capturedRawArtifacts = [
          ...nbm.frames.map((frame): PreparedRawArtifact => ({ role: `nbm-grib2-f${String(frame.identity.leadHours).padStart(2, '0')}`, contentType: frame.contentType, sourceUrl: input.sourceUrl ?? null, bytes: frame.rawBytes })),
          { role: 'modis-lai-raster', contentType: capture.lai.contentType!, sourceUrl: null, bytes: lai.rawBytes },
          { role: 'lf2022-canopy-height-raster', contentType: capture.canopyHeight.contentType!, sourceUrl: canopy.metadata.sourceUrl, bytes: canopy.rawBytes },
        ];
        input.onSolved?.(solvedSeries);
        onStatus?.(`WFIELD worker complete · ${workerResult.elapsedMs.toFixed(1)} ms · peak ${workerResult.peakMemoryBytes} B`);
      }
      const rawArtifacts = capturedRawArtifacts ?? input.rawArtifacts ?? [];
      if (rawArtifacts.length === 0) throw new Error('wind provider requires trusted raw source artifacts');
      if (solvedSeries.rows !== grid.rows || solvedSeries.cols !== grid.cols || solvedSeries.cellCount !== grid.size) throw new Error('wind field coverage does not match simulation grid');
      if (solvedSeries.frames.length !== 25 || solvedSeries.validTimesMs.length !== 25) throw new Error('wind field requires all 25 validated frames');
      for (const frame of solvedSeries.frames) {
        if (frame.eastMps.length !== grid.size || frame.northMps.length !== grid.size || frame.verticalMps.length !== grid.size * frame.levels) throw new Error('wind frame coverage is incomplete');
        for (let i = 0; i < grid.size; i++) if (!Number.isFinite(frame.eastMps[i]) || !Number.isFinite(frame.northMps[i])) throw new Error('wind frame contains non-finite values');
        for (let i = 0; i < frame.verticalMps.length; i++) if (!Number.isFinite(frame.verticalMps[i])) throw new Error('wind frame contains non-finite values');
      }
      const requestedAtMs = input.requestedAtMs ?? Date.now();
      const retrievedAtMs = input.retrievedAtMs ?? requestedAtMs;
      if (retrievedAtMs < requestedAtMs) throw new Error('wind capture retrieval precedes request');
      const benchmark = solvedSeries.diagnostics[0];
      prepared = copyPreparedProviderResult({ providerId: WIND_FIELD_PROVIDER_ID, providerVersion: solvedSeries.provenance.methodVersion as string, source, requestedAtMs, retrievedAtMs, validTimesMs: solvedSeries.validTimesMs, coverage: input.coverage ?? { coveredCells: grid.size, totalCells: grid.size, percent: 100 }, resolution: { x: grid.cellSizeM, y: grid.cellSizeM, unit: 'simulation-cell' }, nodata: { count: 0, value: null }, configurationIdentity: JSON.stringify({ rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, methodVersion: solvedSeries.provenance.methodVersion, mesh: benchmark?.mesh, weights: benchmark?.weights }), rawArtifacts });
      onStatus?.(`WFIELD 3-D ready · ${solvedSeries.frames.length} frames · raw NBM comparison-only`);
    },
    prepared: () => prepared ? copyPreparedProviderResult(prepared) : null,
    takePrepared: () => { const result = prepared; prepared = null; return result; },
    releasePrepared: () => { prepared = null; },
  };
}
