import { describe, expect, it } from 'vitest';
import { buildWindFieldSeries } from '../data/windField';
import { decodeWindSeries, encodeWindSeries, windFrameHash } from '../data/runBundle';
import { sha256 } from '../data/moistureStorage';
import type { RunManifest } from '../data/runManifest';

const mesh = { rows: 1, cols: 1, levels: 2, cellSizeM: 30, terrainM: new Float32Array([0]), levelFractions: [0, 1] };
const series = buildWindFieldSeries(Array.from({ length: 25 }, (_, i) => ({ validTimeMs: i * 3_600_000, rows: 1, cols: 1, eastMps: new Float32Array([i + 0.25]), northMps: new Float32Array([2 - i * 0.05]) })), mesh);
async function manifestFragment(): Promise<NonNullable<RunManifest['windField']>> {
  const bytes = await encodeWindSeries(series);
  return {
    methodVersion: series.provenance.methodVersion as string,
    selectedWindMode: 'terrain-solved-10m',
    horizonStartMs: series.validTimesMs[0],
    horizonEndMs: series.validTimesMs[24],
    frameCount: 25,
    frameHashes: await Promise.all(series.frames.map((frame) => windFrameHash(frame))),
    solvedSeriesHash: await sha256(bytes),
    convergence: { maxIterations: 1, maxResidual: 0, allConverged: true },
    disclosure: 'test',
  };
}

describe('T11 wind bundle export/import round trip', () => {
  it('serializes horizon and all 25 canonical frame hashes and replays exactly', async () => {
    const bytes = await encodeWindSeries(series);
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    expect(payload.horizonStartMs).toBe(series.validTimesMs[0]);
    expect(payload.horizonEndMs).toBe(series.validTimesMs[24]);
    expect(payload.frameHashes).toHaveLength(25);
    expect(payload.frameHashes).toEqual(await Promise.all(series.frames.map((frame) => windFrameHash(frame))));
    const expected = await manifestFragment();
    const decoded = await decodeWindSeries(bytes, expected, await sha256(bytes));
    expect(decoded.rows).toBe(series.rows);
    expect(decoded.cols).toBe(series.cols);
    expect([...decoded.validTimesMs]).toEqual([...series.validTimesMs]);
    for (let index = 0; index < 25; index++) {
      expect(Array.from(decoded.frames[index].eastMps)).toEqual(Array.from(series.frames[index].eastMps));
      expect(Array.from(decoded.frames[index].northMps)).toEqual(Array.from(series.frames[index].northMps));
      expect(Array.from(decoded.frames[index].verticalMps)).toEqual(Array.from(series.frames[index].verticalMps));
      expect(decoded.frames[index].levels).toBe(series.frames[index].levels);
    }
    expect(decoded.provenance).toEqual(series.provenance);
  });
  it('rejects the pre-fix artifact shape that omits horizon and frame hashes', async () => {
    const bytes = await encodeWindSeries(series);
    const legacy = JSON.parse(new TextDecoder().decode(bytes));
    delete legacy.horizonStartMs; delete legacy.horizonEndMs; delete legacy.frameHashes;
    const legacyBytes = new TextEncoder().encode(JSON.stringify(legacy)).buffer as ArrayBuffer;
    await expect(decodeWindSeries(legacyBytes, await manifestFragment(), await sha256(legacyBytes))).rejects.toThrow(/horizon|frame hash/);
  });
  it('rejects tampered frame vectors against the serialized canonical hashes', async () => {
    const bytes = await encodeWindSeries(series);
    const tampered = JSON.parse(new TextDecoder().decode(bytes));
    tampered.frames[7].eastMps[0] += 0.5;
    const tamperedBytes = new TextEncoder().encode(JSON.stringify(tampered)).buffer as ArrayBuffer;
    await expect(decodeWindSeries(tamperedBytes)).rejects.toThrow(/frame hash/);
  });
  it('rejects a horizon that does not bind the serialized valid times', async () => {
    const bytes = await encodeWindSeries(series);
    const skewed = JSON.parse(new TextDecoder().decode(bytes));
    skewed.horizonEndMs += 3_600_000;
    const skewedBytes = new TextEncoder().encode(JSON.stringify(skewed)).buffer as ArrayBuffer;
    await expect(decodeWindSeries(skewedBytes)).rejects.toThrow(/horizon/);
  });
});
