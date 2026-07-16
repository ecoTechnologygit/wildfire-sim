import { describe, expect, it } from 'vitest';
import { validateModisLaiImport } from '../data/modisLai';
import { validateLf2022CanopyHeight } from '../data/landfireCanopyHeight';

describe('T11 source import fail-closed validation', () => {
  const bytes = new ArrayBuffer(16);
  const hash = '0000000000000000000000000000000000000000000000000000000000000000';
  const laiMetadata = { collection: 'MCD15A2H', version: '061', granuleIds: ['MCD15A2H.A2026185.H09V05'], compositeStartMs: 0, compositeEndMs: 86_400_000, units: 'scaled integer', scale: .1, crs: 'EPSG:4326', width: 1, height: 1, west: 0, south: 0, east: 1, north: 1, nativeResolutionM: 500, earthdataProvider: 'NASA LP DAAC', appEearsTaskId: 'APP-test', geotransform: [0, 1, 0, 1, 0, -1], sourceCoverage: '0,0,1,1' } as const;
  const canopyMetadata = { dataset: 'LF2022_CH_CONUS', pixelType: 'S16', nodata: -9999, resolutionM: 30, units: 'metres × 10', crs: 'EPSG:4326', width: 1, height: 1, west: 0, south: 0, east: 1, north: 1, sourceUrl: 'https://data.usgs.gov/', earthdataProduct: 'LF2022_CH_CONUS', geotransform: [0, 1, 0, 1, 0, -1], sourceCellIds: ['LF2022_CH_CONUS:0'], sourceCoverage: '0,0,1,1' } as const;
  it('rejects non-official MODIS collection and bad QA', async () => {
    await expect(validateModisLaiImport({ metadata: laiMetadata, rawBytes: bytes, scaledValues: [20], qa: [1], sourceCellIds: ['MCD15A2H.A2026185.H09V05:0'], contentType: 'image/tiff', expectedSha256: hash, declaredByteLength: 16 })).rejects.toThrow(/hash|QA/);
  });
  it('requires official canopy metadata and source identity', async () => {
    await expect(validateLf2022CanopyHeight({ metadata: canopyMetadata, rawBytes: bytes, rawValues: [125], contentType: 'application/geotiff', expectedSha256: hash, declaredByteLength: 16, qa: [0], sourceCellIds: ['LF2022_CH_CONUS:0'] })).rejects.toThrow(/hash/);
  });
  it('rejects generic binary and octet-stream content types for MODIS rasters', async () => {
    for (const contentType of ['application/octet-stream', 'application/binary', 'binary/tiff-like']) {
      await expect(validateModisLaiImport({ metadata: laiMetadata, rawBytes: bytes, scaledValues: [20], qa: [0], sourceCellIds: ['MCD15A2H.A2026185.H09V05:0'], contentType, expectedSha256: hash, declaredByteLength: 16 })).rejects.toThrow(/content type/);
    }
  });
  it('rejects generic binary and octet-stream content types for canopy rasters', async () => {
    for (const contentType of ['application/octet-stream', 'application/binary', 'tiff']) {
      await expect(validateLf2022CanopyHeight({ metadata: canopyMetadata, rawBytes: bytes, rawValues: [125], contentType, expectedSha256: hash, declaredByteLength: 16, qa: [0], sourceCellIds: ['LF2022_CH_CONUS:0'] })).rejects.toThrow(/content type/);
    }
  });
});
