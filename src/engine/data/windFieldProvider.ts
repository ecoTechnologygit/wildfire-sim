import type { SimGrid } from '../grid';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult, type PreparedRawArtifact } from './providers';
import type { WindFieldSeries } from './windField';

export interface WindFieldProviderInput {
  readonly series: WindFieldSeries;
  readonly rawArtifacts: readonly PreparedRawArtifact[];
  readonly sourceUrl?: string;
  readonly sourceName?: string;
  readonly requestedAtMs?: number;
  readonly retrievedAtMs?: number;
  readonly coverage?: { readonly coveredCells: number; readonly totalCells: number; readonly percent: number };
}
/** Prepared-provider adapter; publication remains atomic and raw NBM stays comparison-only. */
export function preparedWindFieldProvider(input: WindFieldProviderInput, onStatus?: (detail: string) => void): LayerProvider {
  let prepared: PreparedProviderResult | null = null;
  const source = { name: input.sourceName ?? 'NOAA NBM direct boundary + WFIELD terrain diagnostic', mode: 'live' as const, url: input.sourceUrl, note: 'NBM native ~2.5 km boundary gradients; solved output diagnostic 10 m field, not a 30 m observation' };
  return {
    id: 'wind-field-wfield-1', source,
    fill(grid: SimGrid): void {
      if (input.series.rows !== grid.rows || input.series.cols !== grid.cols || input.series.cellCount !== grid.size) throw new Error('wind field coverage does not match simulation grid');
      if (input.series.frames.length !== 25 || input.series.validTimesMs.length !== 25) throw new Error('wind field requires all 25 validated frames');
      for (const frame of input.series.frames) { if (frame.eastMps.length !== grid.size || frame.northMps.length !== grid.size) throw new Error('wind frame coverage is incomplete'); for (let i = 0; i < grid.size; i++) if (!Number.isFinite(frame.eastMps[i]) || !Number.isFinite(frame.northMps[i])) throw new Error('wind frame contains non-finite values'); }
      const requestedAtMs = input.requestedAtMs ?? Date.now(); const retrievedAtMs = input.retrievedAtMs ?? requestedAtMs; if (retrievedAtMs < requestedAtMs) throw new Error('wind capture retrieval precedes request');
      prepared = copyPreparedProviderResult({ providerId: 'noaa-nbm-direct-10m-wind+wfield-1', providerVersion: input.series.diagnostics[0]?.methodVersion ?? 'WFIELD-1.0', source, requestedAtMs, retrievedAtMs, validTimesMs: input.series.validTimesMs, coverage: input.coverage ?? { coveredCells: grid.size, totalCells: grid.size, percent: 100 }, resolution: { x: grid.cellSizeM, y: grid.cellSizeM, unit: 'simulation-cell' }, nodata: { count: 0, value: null }, configurationIdentity: JSON.stringify({ rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, methodVersion: input.series.provenance.methodVersion }), rawArtifacts: input.rawArtifacts });
      onStatus?.(`WFIELD-1.0 ready · ${input.series.frames.length} frames · raw NBM comparison-only`);
    },
    prepared: () => prepared ? copyPreparedProviderResult(prepared) : null,
    takePrepared: () => { const result = prepared; prepared = null; return result; },
    releasePrepared: () => { prepared = null; },
  };
}
