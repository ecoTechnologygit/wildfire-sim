import { describe, expect, it } from 'vitest';
import { CompleteProfileUnavailableError, MemoryCompleteProfileStore, exactProfileConfiguration, profileProviders, type CompleteProfile, type CompleteProfileConfiguration } from '../data/completeProfile';
import { sha256 } from '../data/moistureStorage';
import { SimGrid } from '../grid';
import { ConstantEnvironmentField } from '../types';
import { encodeNormalizedWeather } from '../data/weatherProfile';

const configuration: CompleteProfileConfiguration = {
  seed: 74,
  rows: 48,
  cols: 3,
  cellSizeM: 30,
  bbox: { west: -121.1, east: -121.1 + 90 / (111_320 * Math.cos((39.7 * Math.PI) / 180)), south: 39.7 - 720 / 111_320, north: 39.7 + 720 / 111_320 },
  crs: 'EPSG:4326',
  environment: { windSpeedMps: 3, windFromDeg: 270, relHumidityPct: 25, airTempC: 29 },
  tuning: { spreadScale: 1, maxSpreadProb: 1, minutesPerTick: 1 },
  factorOverrides: {},
  spottingEnabled: false,
};
const CELLS = configuration.rows * configuration.cols;

async function profile(): Promise<CompleteProfile> {
  const payloads = {
    elevation: new Float32Array(CELLS).map((_, index) => 100 + index).buffer,
    fuel: new Uint8Array(CELLS).fill(102).buffer,
    moisture1h: new Float32Array(CELLS).fill(4).buffer,
    moisture10h: new Float32Array(CELLS).fill(6).buffer,
    moisture100h: new Float32Array(CELLS).fill(8).buffer,
    evt: new Int16Array(CELLS).fill(7035).buffer,
    weather: encodeNormalizedWeather(new ConstantEnvironmentField(configuration.environment), 'manual-environment', configuration.environment),
  };
  const artifacts = Object.fromEntries(await Promise.all(Object.entries(payloads).map(async ([name, bytes]) => [name, { sha256: await sha256(bytes), byteLength: bytes.byteLength }]))) as CompleteProfile['manifest']['artifacts'];
  return { manifest: { schemaVersion: 1, id: `cp1-1700000000000-${artifacts.elevation.sha256.slice(0, 16)}`, capturedAtMs: 1_700_000_000_000, sourceProfile: 'live-capture', inputs: { elevation: { id: 'usgs-3dep-bare-earth', mode: 'live', validTimesMs: [] }, fuel: { id: 'landfire-lf2024-fbfm40', mode: 'live', validTimesMs: [] }, moisture: { id: 'gridmet-nbm-nelson', mode: 'live', validTimesMs: [1_699_999_200_000, 1_699_920_000_000] }, evt: { id: 'landfire-lf2024-evt', mode: 'live', validTimesMs: [] }, weather: { id: 'manual-environment', mode: 'manual', validTimesMs: [] } }, configuration, artifacts }, ...payloads };
}

describe('explicit complete offline profiles', () => {
  it('retains every mandatory artifact with hashes and installs only a verified exact match', async () => {
    const store = new MemoryCompleteProfileStore();
    const saved = await profile();
    await store.save(saved);
    const source = await store.load(saved.manifest.id);
    const providers = profileProviders(() => Promise.resolve(source), configuration, () => undefined);
    const grid = new SimGrid(configuration);
    await Promise.all([providers.elevation.fill(grid), providers.fuel.fill(grid), providers.deadFuelMoisture.fill(grid), providers.spottingEligibility!.fill(grid)]);
    expect(grid.elevation).toEqual(new Float32Array(saved.elevation));
    expect(grid.fuel).toEqual(new Uint8Array(saved.fuel));
    expect(grid.deadFuelMoisture1hPct).toEqual(new Float32Array(saved.moisture1h));
    expect(grid.deadFuelMoisture10hPct).toEqual(new Float32Array(saved.moisture10h));
    expect(grid.deadFuelMoisture100hPct).toEqual(new Float32Array(saved.moisture100h));
    expect(grid.evt).toEqual(new Int16Array(saved.evt));
    expect(exactProfileConfiguration(configuration, { ...configuration, seed: configuration.seed + 1 })).toBe(false);
  });

  it('rejects corruption and configuration drift before an offline provider can install any input', async () => {
    const store = new MemoryCompleteProfileStore();
    const saved = await profile();
    await store.save(saved);
    const corrupt = await store.load(saved.manifest.id);
    new Uint8Array(corrupt.fuel)[0] ^= 0xff;
    await expect(store.save(corrupt)).rejects.toBeInstanceOf(CompleteProfileUnavailableError);
    const mismatch = { ...configuration, cols: configuration.cols + 1 };
    const providers = profileProviders(() => store.load(saved.manifest.id), mismatch, () => undefined);
    await expect(providers.elevation.fill(new SimGrid(mismatch))).rejects.toThrow(/exactly match/);
  });
});
