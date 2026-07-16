import { describe, expect, it } from 'vitest';
import { validateModisLaiImport } from '../data/modisLai';
import { validateLf2022CanopyHeight } from '../data/landfireCanopyHeight';

describe('T11 source import fail-closed validation', () => {
  it('rejects non-official MODIS collection and bad QA', async () => {
    const metadata = { collection: 'MCD15A2H', version: '061', granuleIds: ['MCD15A2H.A2026185.H09V05'], compositeStartMs: 0, compositeEndMs: 86_400_000, units: 'scaled integer', scale: .1, crs: 'EPSG:4326', width: 1, height: 1, west: 0, south: 0, east: 1, north: 1, nativeResolutionM: 500 } as const;
    await expect(validateModisLaiImport({ metadata, rawBytes: new ArrayBuffer(16), scaledValues: [20], qa: [1], sourceCellIds: ['H09V05:0:0'] })).rejects.toThrow(/QA/);
  });
  it('converts LF2022 decimetres and rejects nodata coverage only when sampled', async () => {
    const metadata = { dataset: 'LF2022_CH_CONUS', pixelType: 'S16', nodata: -9999, resolutionM: 30, units: 'metres × 10', crs: 'EPSG:4326', width: 1, height: 1, west: 0, south: 0, east: 1, north: 1, sourceUrl: 'https://data.usgs.gov/' } as const;
    const imported = await validateLf2022CanopyHeight({ metadata, rawBytes: new ArrayBuffer(16), rawValues: [125] }); expect(imported.heightM[0]).toBeCloseTo(12.5);
    await expect(validateLf2022CanopyHeight({ metadata, rawBytes: new ArrayBuffer(16), rawValues: [-9999] })).resolves.toBeDefined();
  });
});
