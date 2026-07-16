import { describe, expect, it } from 'vitest';
import { buildWindFieldSeries, solveCharnock, type WindFieldSeries } from '../data/windField';
import { preparedWindFieldProvider, type TerrainWindCaptureInputs } from '../data/windFieldProvider';
import { sha256 } from '../data/moistureStorage';
import { SimGrid } from '../grid';

const CYCLE = 1_752_537_600_000;
const BBOX = { west: 2, south: 2, east: 4, north: 4 };
const MESH = { rows: 2, cols: 2, levels: 2, cellSizeM: 30, terrainM: new Float32Array(4), levelFractions: [0, 1], topHeightM: 240 };

async function nbmCapture(overrides: { tamperHash?: boolean; scale?: (lead: number) => number } = {}): Promise<TerrainWindCaptureInputs['nbm']> {
  const scale = overrides.scale ?? ((lead: number) => lead === 0 ? 0 : 1);
  const frames = await Promise.all(Array.from({ length: 25 }, async (_, lead) => {
    const east = new Float32Array(36), north = new Float32Array(36);
    for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) east[r * 6 + c] = c * scale(lead);
    const rawBytes = new TextEncoder().encode(`nbm-grib2-frame-${String(lead).padStart(2, '0')}`).buffer as ArrayBuffer;
    const digest = await sha256(rawBytes);
    return {
      identity: { center: 'US National Weather Service - NCEP' as const, grid: 'NBM-CONUS-2.5km', product: 'NBM' as const, discipline: 0 as const, categories: [2, 2] as const, parameters: ['eastward_wind_10m', 'northward_wind_10m'] as const, cycleTimeMs: CYCLE, leadHours: lead, validTimeMs: CYCLE + lead * 3_600_000, units: 'm s-1' as const, scanOrder: 'west-to-east,north-to-south' as const },
      rows: 6, cols: 6, west: 0, south: 0, east: 6, north: 6,
      eastMps: east, northMps: north, bitmap: new Uint8Array(36).fill(1),
      rawBytes, contentType: 'application/grib2' as const, byteLength: rawBytes.byteLength,
      expectedSha256: overrides.tamperHash && lead === 3 ? 'b'.repeat(64) : digest,
    };
  }));
  return { bbox: { ...BBOX }, haloCells: 1, cycleTimeMs: CYCLE, frames, sourceGrid: { name: 'NBM-CONUS-2.5km', resolutionM: 2500, rows: 6, cols: 6, west: 0, south: 0, east: 6, north: 6, scanOrder: 'west-to-east,north-to-south' } };
}
async function laiCapture(contentType = 'application/x-hdf'): Promise<TerrainWindCaptureInputs['lai']> {
  const rawBytes = new TextEncoder().encode('modis-lai-raster-fixture').buffer as ArrayBuffer;
  return { metadata: { collection: 'MCD15A2H', version: '061', granuleIds: ['MCD15A2H.A2026185.H09V05'], compositeStartMs: CYCLE - 8 * 86_400_000, compositeEndMs: CYCLE, units: 'scaled integer', scale: 0.1, crs: 'EPSG:4326', width: 1, height: 1, west: 0, south: 0, east: 6, north: 6, nativeResolutionM: 500, earthdataProvider: 'NASA LP DAAC', appEearsTaskId: 'APP-t11', geotransform: [0, 6, 0, 6, 0, -6], sourceCoverage: '0,0,6,6' }, rawBytes, scaledValues: [30], qa: [0], sourceCellIds: ['MCD15A2H.A2026185.H09V05:0'], contentType, expectedSha256: await sha256(rawBytes), declaredByteLength: rawBytes.byteLength };
}
async function canopyCapture(): Promise<TerrainWindCaptureInputs['canopyHeight']> {
  const rawBytes = new TextEncoder().encode('lf2022-canopy-raster-fixture').buffer as ArrayBuffer;
  return { metadata: { dataset: 'LF2022_CH_CONUS', pixelType: 'S16', nodata: -9999, resolutionM: 30, units: 'metres × 10', crs: 'EPSG:4326', width: 1, height: 1, west: 0, south: 0, east: 6, north: 6, sourceUrl: 'https://landfire.gov/ch', earthdataProduct: 'LF2022_CH_CONUS', geotransform: [0, 6, 0, 6, 0, -6], sourceCellIds: ['LF2022_CH_CONUS:0'], sourceCoverage: '0,0,6,6' }, rawBytes, rawValues: [200], qa: [0], sourceCellIds: ['LF2022_CH_CONUS:0'], contentType: 'image/tiff', expectedSha256: await sha256(rawBytes), declaredByteLength: rawBytes.byteLength };
}
/** Cells: row0 = grass/grass, row1 = water/forest. */
async function captureInputs(): Promise<TerrainWindCaptureInputs> {
  return { nbm: await nbmCapture(), lai: await laiCapture(), canopyHeight: await canopyCapture(), lifeformClass: ['grass', 'grass', 'water', 'forest'], waterState: [false, false, true, false] };
}
function previewSeries(): WindFieldSeries {
  return buildWindFieldSeries(Array.from({ length: 25 }, (_, i) => ({ validTimeMs: CYCLE + i * 3_600_000, rows: 2, cols: 2, eastMps: new Float32Array(4), northMps: new Float32Array(4) })), MESH);
}
function grid(): SimGrid { return new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, bbox: { ...BBOX }, seed: 7 }); }

describe('T11 production terrain-wind preparation consumes the validators', () => {
  it('validates captures, maps geographically, solves per-frame surfaces, and binds real provenance', async () => {
    let solved: WindFieldSeries | null = null;
    const provider = preparedWindFieldProvider({ series: previewSeries(), capture: await captureInputs(), mesh: MESH, sourceUrl: 'https://nomads.ncep.noaa.gov/nbm', onSolved: (result) => { solved = result; } });
    await provider.fill(grid());
    if (!solved) throw new Error('onSolved was never invoked');
    const series: WindFieldSeries = solved;
    expect(series.frames).toHaveLength(25);
    /** Frame 0 is calm across the horizon: zero-wind water Charnock z0=0 is accepted and the whole field is zero. */
    expect(Array.from(series.frames[0].eastMps)).toEqual([0, 0, 0, 0]);
    /** Geographic mapping: grass cell centres at lng 2.5/3.5 surface source columns 2/3 → solved ratio 3/2 (index scaling maps edge columns 0/5 and zeroes the first column). */
    const windy = series.frames[12];
    expect(windy.eastMps[0]).toBeGreaterThan(0);
    expect(windy.eastMps[1] / windy.eastMps[0]).toBeCloseTo(1.5, 6);
    /** Per-frame water Charnock: solved 10 m water wind derives from THIS frame's speed and exact z0 (no 1e-6 clamp, no frame-0 derivation). */
    const charnock = solveCharnock(2);
    const expectedWater10m = (10 / 240) * (charnock.frictionVelocityMps / 0.4) * Math.log(240 / charnock.z0M);
    expect(windy.eastMps[2]).toBeCloseTo(expectedWater10m, 5);
    /** Real bound source metadata, never prose placeholders: assert against the exact fixture-derived identities. */
    const nbm = await nbmCapture();
    const frameHashes = await Promise.all(nbm.frames.map((frame) => sha256(frame.rawBytes)));
    expect(series.provenance).toMatchObject({
      sourceMetadata: {
        nbm: { grid: 'NBM-CONUS-2.5km', cycleTimeMs: CYCLE, haloCells: 1, frames: nbm.frames.map((frame, lead) => ({ leadHours: lead, validTimeMs: CYCLE + lead * 3_600_000, sha256: frameHashes[lead], byteLength: frame.byteLength })) },
        lai: { granuleIds: ['MCD15A2H.A2026185.H09V05'], appEearsTaskId: 'APP-t11', qaGoodCells: 1 },
        canopyHeight: { dataset: 'LF2022_CH_CONUS', sourceUrl: 'https://landfire.gov/ch' },
      },
      sourceCellIdentities: ['LF2022_CH_CONUS:0', 'MCD15A2H.A2026185.H09V05:0'],
      mapping: { method: 'geographic-bilinear-cell-center', haloCells: 1, source: { rows: 6, cols: 6 }, target: { rows: 2, cols: 2 } },
    });
    /** Raw artifacts derive from the validated captures with official content types. */
    const prepared = provider.prepared?.();
    expect(prepared?.rawArtifacts).toHaveLength(27);
    expect(prepared?.rawArtifacts[0]).toMatchObject({ role: 'nbm-grib2-f00', contentType: 'application/grib2' });
    expect(prepared?.rawArtifacts[25]).toMatchObject({ role: 'modis-lai-raster', contentType: 'application/x-hdf' });
    expect(prepared?.rawArtifacts[26]).toMatchObject({ role: 'lf2022-canopy-height-raster', contentType: 'image/tiff', sourceUrl: 'https://landfire.gov/ch' });
  });
  it('fails closed on a tampered NBM raw hash', async () => {
    const capture = { ...(await captureInputs()), nbm: await nbmCapture({ tamperHash: true }) };
    const provider = preparedWindFieldProvider({ series: previewSeries(), capture, mesh: MESH });
    await expect(provider.fill(grid())).rejects.toThrow(/hash mismatch/);
  });
  it('fails closed on a generic octet-stream LAI raster', async () => {
    const capture = { ...(await captureInputs()), lai: await laiCapture('application/octet-stream') };
    const provider = preparedWindFieldProvider({ series: previewSeries(), capture, mesh: MESH });
    await expect(provider.fill(grid())).rejects.toThrow(/content type/);
  });
  it('fails closed when the source grid cannot honour the declared halo', async () => {
    const nbm = await nbmCapture();
    const capture = { ...(await captureInputs()), nbm: { ...nbm, haloCells: 3 } };
    const provider = preparedWindFieldProvider({ series: previewSeries(), capture, mesh: MESH });
    await expect(provider.fill(grid())).rejects.toThrow(/halo/);
  });
  it('fails closed when the capture bbox does not match the simulation grid', async () => {
    const nbm = await nbmCapture();
    const capture = { ...(await captureInputs()), nbm: { ...nbm, bbox: { west: 2, south: 2, east: 4, north: 4.5 } } };
    const provider = preparedWindFieldProvider({ series: previewSeries(), capture, mesh: MESH });
    await expect(provider.fill(grid())).rejects.toThrow(/bbox/);
  });
  it('fails closed on incomplete lifeform/water-state arrays', async () => {
    const capture: TerrainWindCaptureInputs = { ...(await captureInputs()), lifeformClass: ['grass'], waterState: [false] };
    const provider = preparedWindFieldProvider({ series: previewSeries(), capture, mesh: MESH });
    await expect(provider.fill(grid())).rejects.toThrow(/lifeform and water-state/);
  });
});
