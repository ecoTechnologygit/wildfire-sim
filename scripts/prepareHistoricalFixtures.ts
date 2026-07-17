/**
 * Historical replay fixture preparation.
 *
 * Deterministically reduces the committed raw source artifacts under
 * `src/engine/__fixtures__/historical/<incident>/raw/` into the pinned
 * per-cell engine inputs and replay manifests consumed by `npm run validate`.
 *
 * Network policy: observed-progression truth (GeoMAC perimeter zips) MUST
 * already be committed; this script refuses to fetch it. Engine inputs
 * (3DEP, LANDFIRE LF2016, gridMET, Open-Meteo ERA5 archive) are fetched once
 * when their raw capture is absent and reused byte-exact afterwards, so a
 * re-run against committed raw bytes is fully offline and reproducible.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fromArrayBuffer } from 'geotiff';
import { SimGrid } from '../src/engine/grid';
import { FBFM, FUEL_BURNABLE, type BBox } from '../src/engine/types';
import { applyFbfmRaster, type FbfmRaster } from '../src/engine/data/landfire';
import { build3depExportRequest, decode3depGeoTiff, resample3depElevation } from '../src/engine/data/usgs3dep';
import { buildGridMetUrl, decodeGridMet, selectGridMetAt, GRIDMET_URL } from '../src/engine/data/gridmet';
import { sampleBilinear } from '../src/engine/data/bilinear';
import { conditionNelson72, NELSON_LOOKBACK_HOURS, type NelsonWeatherHour } from '../src/engine/data/nelson';
import { rasterizeBurnedExtent } from '../src/engine/validation/raster';
import { validateHistoricalReplayManifest, validateFixtureSeparation } from '../src/engine/validation/manifest';
import type { HistoricalReplayManifest, PolygonGeometry, ReplayInputArtifact } from '../src/engine/validation/types';

const FIXTURE_ROOT = join(process.cwd(), 'src', 'engine', '__fixtures__', 'historical');
const M_PER_DEG_LAT = 111_320;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const LF2016_IMAGE_SERVER = 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2016/LF2016_FBFM40_CONUS/ImageServer';
const OPEN_METEO_ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';

interface PerimeterSpec {
  file: string;
  /** UTC datetime encoded in the GeoMAC filename (verified equal to the DBF attribute). */
  filenameTimestamp: string;
}

interface IncidentSpec {
  dir: string;
  role: 'training' | 'held-out';
  incidentId: string;
  irwinId: string;
  incidentName: string;
  /** CAL FIRE-recorded ignition, converted PDT -> UTC. */
  ignitionTime: string;
  ignitionEvidence: string;
  /** Recorded ignition point when the source provides one; else the first-perimeter centroid is used. */
  ignitionPoint: { lat: number; lon: number } | null;
  cellSizeM: number;
  padM: number;
  tickMinutes: number;
  seed: number;
  horizonMinutesAfterLastObserved: number;
  perimeters: PerimeterSpec[];
}

const INCIDENTS: IncidentSpec[] = [
  {
    dir: 'hirz-2018',
    role: 'training',
    incidentId: '2018-CASHF-001223',
    irwinId: '{2E282FDE-92E2-4829-8599-BCEFAAC96047}',
    incidentName: 'Hirz Fire',
    ignitionTime: '2018-08-09T08:55:00.000Z',
    ignitionEvidence: 'CAL FIRE incident page: started 2018-08-09 01:55 AM PDT, Shasta-Trinity National Forest (https://www.fire.ca.gov/incidents/2018/8/9/hirz-fire)',
    ignitionPoint: null,
    cellSizeM: 60,
    padM: 500,
    tickMinutes: 1,
    seed: 20180809,
    horizonMinutesAfterLastObserved: 360,
    perimeters: [
      { file: 'ca_hirz_20180809_1330_dd83.zip', filenameTimestamp: '2018-08-09T13:30:00.000Z' },
      { file: 'ca_hirz_20180810_2357_dd83.zip', filenameTimestamp: '2018-08-10T23:57:00.000Z' },
      { file: 'ca_hirz_20180811_2340_dd83.zip', filenameTimestamp: '2018-08-11T23:40:00.000Z' },
    ],
  },
  {
    dir: 'delta-2018',
    role: 'held-out',
    incidentId: '2018-CASHF-001444',
    irwinId: '{A93E1B54-65CD-4C63-BD08-10697F88A250}',
    incidentName: 'Delta Fire',
    ignitionTime: '2018-09-05T19:51:00.000Z',
    ignitionEvidence: 'CAL FIRE incident page: started 2018-09-05 12:51 PM PDT at 40.9425,-122.43 (https://www.fire.ca.gov/incidents/2018/9/5/delta-fire)',
    ignitionPoint: { lat: 40.9425, lon: -122.43 },
    cellSizeM: 120,
    padM: 500,
    tickMinutes: 1,
    seed: 20180905,
    horizonMinutesAfterLastObserved: 360,
    perimeters: [
      { file: 'ca_delta_20180905_2201_dd83.zip', filenameTimestamp: '2018-09-05T22:01:00.000Z' },
      { file: 'ca_delta_20180906_0300_dd83.zip', filenameTimestamp: '2018-09-06T03:00:00.000Z' },
      { file: 'ca_delta_20180907_0535_dd83.zip', filenameTimestamp: '2018-09-07T05:35:00.000Z' },
    ],
  },
];

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// ── Minimal ZIP / SHP / DBF readers (raw truth is the committed zip bytes) ──

function readZipEntries(bytes: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip: end-of-central-directory not found');
  const count = bytes.readUInt16LE(eocd + 10);
  let offset = bytes.readUInt32LE(eocd + 16);
  const entries = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error('zip: bad central directory entry');
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) entries.set(name, Buffer.from(compressed));
    else if (method === 8) entries.set(name, inflateRawSync(compressed));
    else throw new Error(`zip: unsupported compression method ${method} for ${name}`);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

type LonLatRing = [number, number][];

function parseShpPolygonRings(shp: Buffer): LonLatRing[] {
  const fileLength = shp.readUInt32BE(24) * 2;
  const rings: LonLatRing[] = [];
  let position = 100;
  while (position < fileLength) {
    const contentLength = shp.readUInt32BE(position + 4);
    const shapeType = shp.readUInt32LE(position + 8);
    if (shapeType === 5) {
      const parts = shp.readUInt32LE(position + 44);
      const points = shp.readUInt32LE(position + 48);
      const partsStart = position + 52;
      const pointsStart = partsStart + 4 * parts;
      const partIndex: number[] = [];
      for (let p = 0; p < parts; p++) partIndex.push(shp.readUInt32LE(partsStart + 4 * p));
      for (let p = 0; p < parts; p++) {
        const start = partIndex[p];
        const end = p + 1 < parts ? partIndex[p + 1] : points;
        const ring: LonLatRing = [];
        for (let v = start; v < end; v++) {
          ring.push([shp.readDoubleLE(pointsStart + 16 * v), shp.readDoubleLE(pointsStart + 16 * v + 8)]);
        }
        rings.push(ring);
      }
    } else if (shapeType !== 0) {
      throw new Error(`shp: unsupported shape type ${shapeType}`);
    }
    position += 8 + contentLength * 2;
  }
  if (rings.length === 0) throw new Error('shp: no polygon rings');
  return rings;
}

function parseDbfRecords(dbf: Buffer): Record<string, string>[] {
  const recordCount = dbf.readUInt32LE(4);
  const headerSize = dbf.readUInt16LE(8);
  const recordSize = dbf.readUInt16LE(10);
  const fields: { name: string; length: number }[] = [];
  for (let position = 32; dbf[position] !== 0x0d; position += 32) {
    const name = dbf.subarray(position, position + 11).toString('ascii').split('\0')[0];
    fields.push({ name, length: dbf[position + 16] });
  }
  const records: Record<string, string>[] = [];
  for (let index = 0; index < recordCount; index++) {
    const start = headerSize + index * recordSize;
    if (dbf[start] === 0x2a) continue;
    const record: Record<string, string> = {};
    let offset = start + 1;
    for (const field of fields) {
      record[field.name] = dbf.subarray(offset, offset + field.length).toString('latin1').trim();
      offset += field.length;
    }
    records.push(record);
  }
  return records;
}

/** GeoMAC DBF datetimes ('8/9/2018 1:30:00 PM') are declared Etc/UTC. */
function parseGeomacDbfDatetime(text: string): string {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/.exec(text);
  if (!match) throw new Error(`unrecognized GeoMAC DBF datetime: ${text}`);
  const [, month, day, year, rawHour, minute, second, half] = match;
  let hour = Number(rawHour) % 12;
  if (half === 'PM') hour += 12;
  const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), hour, Number(minute), Number(second));
  return new Date(ms).toISOString();
}

// ── Raw artifact acquisition (cache-first; committed bytes win) ─────────────

interface RawRecord {
  path: string;
  requestUrl: string;
  sha256: string;
  bytes: number;
  acquiredAt: string;
  license: string;
  transformation: string;
}

async function fetchCached(absolutePath: string, url: string, expectTiff: boolean): Promise<{ bytes: Buffer; fetched: boolean }> {
  if (existsSync(absolutePath)) return { bytes: readFileSync(absolutePath), fetched: false };
  process.stderr.write(`fetching ${url}\n`);
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (expectTiff && !contentType.includes('tiff')) throw new Error(`expected GeoTIFF, got '${contentType}' from ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, bytes);
  return { bytes, fetched: true };
}

// ── Grid construction: one local equirectangular plane per incident ────────

interface LocalGrid {
  bbox: BBox;
  rows: number;
  cols: number;
  cellSizeM: number;
  mPerDegLon: number;
  crs: string;
  toLocal(lon: number, lat: number): [number, number];
}

function buildLocalGrid(union: { west: number; south: number; east: number; north: number }, cellSizeM: number, padM: number): LocalGrid {
  const midLat = (union.south + union.north) / 2;
  const mPerDegLon = M_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
  const west = union.west - padM / mPerDegLon;
  const south = union.south - padM / M_PER_DEG_LAT;
  const widthM = (union.east - west) * mPerDegLon + padM;
  const heightM = (union.north - south) * M_PER_DEG_LAT + padM;
  const cols = Math.ceil(widthM / cellSizeM);
  const rows = Math.ceil(heightM / cellSizeM);
  const east = west + (cols * cellSizeM) / mPerDegLon;
  const north = south + (rows * cellSizeM) / M_PER_DEG_LAT;
  return {
    bbox: { west, south, east, north },
    rows,
    cols,
    cellSizeM,
    mPerDegLon,
    crs: `local-equirectangular;anchor=${west},${south};mPerDegLon=${mPerDegLon};mPerDegLat=${M_PER_DEG_LAT}`,
    toLocal: (lon, lat) => [(lon - west) * mPerDegLon, (lat - south) * M_PER_DEG_LAT],
  };
}

// ── Weather (Open-Meteo ERA5 archive) ───────────────────────────────────────

interface HourlyWeather {
  timesMs: number[];
  temperatureC: number[];
  relativeHumidityPct: number[];
  precipitationMm: number[];
  shortwaveWm2: number[];
  windSpeedMps: number[];
  windFromDeg: number[];
}

function parseOpenMeteo(bytes: Buffer): HourlyWeather {
  const body = JSON.parse(bytes.toString('utf8')) as {
    hourly: {
      time: string[]; temperature_2m: number[]; relative_humidity_2m: number[];
      precipitation: number[]; shortwave_radiation: number[]; wind_speed_10m: number[]; wind_direction_10m: number[];
    };
  };
  const h = body.hourly;
  const timesMs = h.time.map((t) => Date.parse(`${t}:00.000Z`));
  const lengths = [h.temperature_2m, h.relative_humidity_2m, h.precipitation, h.shortwave_radiation, h.wind_speed_10m, h.wind_direction_10m].map((a) => a.length);
  if (lengths.some((l) => l !== timesMs.length)) throw new Error('Open-Meteo hourly arrays are ragged');
  return {
    timesMs,
    temperatureC: h.temperature_2m,
    relativeHumidityPct: h.relative_humidity_2m,
    precipitationMm: h.precipitation,
    shortwaveWm2: h.shortwave_radiation,
    windSpeedMps: h.wind_speed_10m,
    windFromDeg: h.wind_direction_10m,
  };
}

function nelsonWindow(weather: HourlyWeather, validHourMs: number): NelsonWeatherHour[] {
  const startMs = validHourMs - NELSON_LOOKBACK_HOURS * HOUR_MS;
  const startIndex = weather.timesMs.indexOf(startMs);
  if (startIndex < 0) throw new Error('Nelson initialization boundary is outside the captured weather window');
  const hours: NelsonWeatherHour[] = [];
  for (let i = 0; i <= NELSON_LOOKBACK_HOURS; i++) {
    const index = startIndex + i;
    if (weather.timesMs[index] !== startMs + i * HOUR_MS) throw new Error('captured weather window has hour gaps');
    hours.push({
      airTempC: weather.temperatureC[index],
      relativeHumidityPct: Math.max(0.1, weather.relativeHumidityPct[index]),
      precipitationMm: weather.precipitationMm[index],
      shortwaveWm2: weather.shortwaveWm2[index],
    });
  }
  return hours;
}

function reduceConstantEnvironment(weather: HourlyWeather, fromMs: number, toMs: number) {
  let n = 0, tempSum = 0, rhSum = 0, speedSum = 0, u = 0, v = 0;
  for (let i = 0; i < weather.timesMs.length; i++) {
    const t = weather.timesMs[i];
    if (t < fromMs || t > toMs) continue;
    n++;
    tempSum += weather.temperatureC[i];
    rhSum += weather.relativeHumidityPct[i];
    speedSum += weather.windSpeedMps[i];
    const rad = (weather.windFromDeg[i] * Math.PI) / 180;
    // Unit vector of where the wind blows FROM, weighted by speed.
    u += weather.windSpeedMps[i] * Math.sin(rad);
    v += weather.windSpeedMps[i] * Math.cos(rad);
  }
  if (n === 0) throw new Error('no weather hours inside the replay window');
  const windFromDeg = ((Math.atan2(u, v) * 180) / Math.PI + 360) % 360;
  return {
    windSpeedMps: speedSum / n,
    windFromDeg,
    relHumidityPct: rhSum / n,
    airTempC: tempSum / n,
    hoursAveraged: n,
  };
}

// ── Main per-incident preparation ───────────────────────────────────────────

interface EvidenceAcquisition {
  artifacts: Record<string, { originalUrl: string; archiveUrl: string; bytes: number; sha256: string; acquiredAt: string }>;
}

async function prepareIncident(spec: IncidentSpec, evidence: EvidenceAcquisition): Promise<HistoricalReplayManifest> {
  const incidentRoot = join(FIXTURE_ROOT, spec.dir);
  const ignitionMs = Date.parse(spec.ignitionTime);

  // 1. Observed progression truth from the committed GeoMAC zips.
  const observedRaw = spec.perimeters.map((perimeter) => {
    const rawPath = join(incidentRoot, 'raw', perimeter.file);
    if (!existsSync(rawPath)) throw new Error(`missing committed perimeter artifact ${perimeter.file}; progression truth is never fetched here`);
    const bytes = readFileSync(rawPath);
    const evidenceRecord = evidence.artifacts[`${spec.dir}/raw/${perimeter.file}`];
    if (!evidenceRecord) throw new Error(`no acquisition evidence for ${perimeter.file}`);
    if (evidenceRecord.sha256 !== sha256(bytes)) throw new Error(`committed ${perimeter.file} does not match its recorded acquisition hash`);
    const entries = readZipEntries(bytes);
    const shpName = [...entries.keys()].find((n) => n.toLowerCase().endsWith('.shp'));
    const dbfName = [...entries.keys()].find((n) => n.toLowerCase().endsWith('.dbf'));
    if (!shpName || !dbfName) throw new Error(`${perimeter.file} lacks .shp/.dbf members`);
    const rings = parseShpPolygonRings(entries.get(shpName)!);
    const records = parseDbfRecords(entries.get(dbfName)!);
    if (records.length !== 1) throw new Error(`${perimeter.file} must contain exactly one perimeter record`);
    const attrs = records[0];
    if (attrs.incidentID !== spec.incidentId) throw new Error(`${perimeter.file} incidentID ${attrs.incidentID} != ${spec.incidentId}`);
    if (attrs.irwinid.toUpperCase() !== spec.irwinId.toUpperCase()) throw new Error(`${perimeter.file} IRWIN ${attrs.irwinid} != ${spec.irwinId}`);
    const attributeTimestamp = parseGeomacDbfDatetime(attrs.perDatTime);
    if (Date.parse(attributeTimestamp) !== Date.parse(perimeter.filenameTimestamp)) {
      throw new Error(`${perimeter.file} DBF datetime ${attributeTimestamp} != filename datetime ${perimeter.filenameTimestamp}`);
    }
    return { perimeter, bytes, rings, attributeTimestamp, evidenceRecord };
  });

  // 2. Common grid over the padded union of every observed ring.
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const { rings } of observedRaw) {
    for (const ring of rings) for (const [lon, lat] of ring) {
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  const local = buildLocalGrid({ west, south, east, north }, spec.cellSizeM, spec.padM);
  const gridConfig = { rows: local.rows, cols: local.cols, cellSizeM: spec.cellSizeM, bbox: local.bbox, seed: spec.seed };
  const grid = new SimGrid(gridConfig);

  // 3. Terrain: USGS 3DEP F32 export with the provider's own request/collar contract.
  const elevationRequest = build3depExportRequest(grid);
  const elevationPath = join(incidentRoot, 'raw', 'elevation_3dep.tif');
  const elevationFetch = await fetchCached(elevationPath, elevationRequest.url, true);
  const elevationRaster = await decode3depGeoTiff(elevationFetch.bytes.buffer.slice(elevationFetch.bytes.byteOffset, elevationFetch.bytes.byteOffset + elevationFetch.bytes.byteLength) as ArrayBuffer);
  const elevationSamples = resample3depElevation(grid, elevationRaster);

  // 4. Fuel: LANDFIRE LF2016 (pre-fire vintage) FBFM40, provider-style export + nearest resample.
  const dLngDeg = (local.bbox.east - local.bbox.west) / local.cols;
  const dLatDeg = (local.bbox.north - local.bbox.south) / local.rows;
  const lfSize = Math.min(2048, Math.ceil(Math.max(local.cols, (local.rows * dLngDeg) / dLatDeg) * (spec.cellSizeM / 30)));
  const lfUrl = `${LF2016_IMAGE_SERVER}/exportImage?bbox=${local.bbox.west},${local.bbox.south},${local.bbox.east},${local.bbox.north}` +
    `&bboxSR=4326&imageSR=4326&size=${lfSize},${lfSize}&format=tiff&pixelType=S16&interpolation=RSP_NearestNeighbor&f=image`;
  const fuelPath = join(incidentRoot, 'raw', 'fbfm40_lf2016.tif');
  const fuelFetch = await fetchCached(fuelPath, lfUrl, true);
  const fuelTiff = await fromArrayBuffer(fuelFetch.bytes.buffer.slice(fuelFetch.bytes.byteOffset, fuelFetch.bytes.byteOffset + fuelFetch.bytes.byteLength) as ArrayBuffer);
  const fuelImage = await fuelTiff.getImage();
  const [minX, minY, maxX, maxY] = fuelImage.getBoundingBox();
  const fuelRaster: FbfmRaster = {
    data: (await fuelImage.readRasters())[0] as Int16Array,
    width: fuelImage.getWidth(),
    height: fuelImage.getHeight(),
    west: minX,
    north: maxY,
    dLng: (maxX - minX) / fuelImage.getWidth(),
    dLat: (maxY - minY) / fuelImage.getHeight(),
  };
  const unknownFuelCells = applyFbfmRaster(grid, fuelRaster);
  if (unknownFuelCells > grid.size * 0.05) throw new Error(`LF2016 FBFM40 left ${unknownFuelCells}/${grid.size} cells unknown`);

  // 5. Dead-fuel moisture: gridMET fm100 (100 h) + repo Nelson conditioning (1 h / 10 h).
  const ignitionDayMs = Math.floor(ignitionMs / DAY_MS) * DAY_MS;
  const gridMetUrl = buildGridMetUrl(local.bbox, ignitionDayMs - DAY_MS, ignitionDayMs + DAY_MS);
  const gridMetPath = join(incidentRoot, 'raw', 'gridmet_fm100.nc');
  const gridMetFetch = await fetchCached(gridMetPath, gridMetUrl, false);
  const gridMetDecoded = decodeGridMet(gridMetFetch.bytes.buffer.slice(gridMetFetch.bytes.byteOffset, gridMetFetch.bytes.byteOffset + gridMetFetch.bytes.byteLength) as ArrayBuffer);
  const gridMet = selectGridMetAt(gridMetDecoded, ignitionMs, ignitionMs, 7 * DAY_MS);
  const hundredHour = new Float32Array(grid.size);
  for (let row = 0; row < local.rows; row++) {
    const lat = local.bbox.north - (row + 0.5) * dLatDeg;
    for (let col = 0; col < local.cols; col++) {
      const lon = local.bbox.west + (col + 0.5) * dLngDeg;
      const value = sampleBilinear(gridMet.grid, lon, lat);
      if (!Number.isFinite(value)) throw new Error('gridMET 100-hour sample is invalid inside the grid');
      hundredHour[row * local.cols + col] = value;
    }
  }

  const observedTimesMs = spec.perimeters.map((p) => Date.parse(p.filenameTimestamp));
  const horizonMs = observedTimesMs[observedTimesMs.length - 1] + spec.horizonMinutesAfterLastObserved * 60_000;
  const centroidLat = (local.bbox.south + local.bbox.north) / 2;
  const centroidLon = (local.bbox.west + local.bbox.east) / 2;
  const validHourMs = Math.floor(ignitionMs / HOUR_MS) * HOUR_MS;
  const weatherStart = new Date(validHourMs - (NELSON_LOOKBACK_HOURS + 24) * HOUR_MS).toISOString().slice(0, 10);
  const weatherEnd = new Date(horizonMs + 24 * HOUR_MS).toISOString().slice(0, 10);
  const weatherUrl = `${OPEN_METEO_ARCHIVE}?latitude=${centroidLat.toFixed(4)}&longitude=${centroidLon.toFixed(4)}` +
    `&start_date=${weatherStart}&end_date=${weatherEnd}` +
    '&hourly=temperature_2m,relative_humidity_2m,precipitation,shortwave_radiation,wind_speed_10m,wind_direction_10m' +
    '&wind_speed_unit=ms&timezone=UTC';
  const weatherPath = join(incidentRoot, 'raw', 'openmeteo_era5.json');
  const weatherFetch = await fetchCached(weatherPath, weatherUrl, false);
  const weather = parseOpenMeteo(weatherFetch.bytes);
  const nelson = conditionNelson72(nelsonWindow(weather, validHourMs));
  const constant = reduceConstantEnvironment(weather, ignitionMs, horizonMs);

  // 6. Observed geometries on the manifest grid plane.
  const observed = observedRaw.map(({ perimeter, bytes, rings, attributeTimestamp, evidenceRecord }) => ({
    timestamp: perimeter.filenameTimestamp,
    geometry: {
      type: 'Polygon',
      coordinates: rings.map((ring) => ring.map(([lon, lat]) => {
        const [x, y] = local.toLocal(lon, lat);
        // Centimetre precision keeps manifests compact without moving any cell-centre classification.
        return [Math.round(x * 100) / 100, Math.round(y * 100) / 100] as const;
      })),
    } as PolygonGeometry,
    sourceUrl: evidenceRecord.originalUrl,
    archiveUrl: evidenceRecord.archiveUrl,
    sourceFilenameTimestamp: perimeter.filenameTimestamp,
    sourceAttributeTimestamp: attributeTimestamp,
    sha256: sha256(bytes),
  }));

  // 7. Ignition cell: recorded point when available, else first-perimeter centroid;
  //    snapped deterministically to the nearest burnable cell inside the first perimeter.
  const firstObservedRaster = rasterizeBurnedExtent(
    { crs: local.crs, originX: 0, originY: 0, rows: local.rows, cols: local.cols, cellSizeM: spec.cellSizeM, bbox: local.bbox },
    observed[0].geometry,
  );
  let targetRow: number;
  let targetCol: number;
  if (spec.ignitionPoint) {
    const cell = grid.lngLatToCell(spec.ignitionPoint.lon, spec.ignitionPoint.lat);
    if (!cell) throw new Error('recorded ignition point lies outside the grid');
    targetRow = cell.row;
    targetCol = cell.col;
  } else {
    const ring = observedRaw[0].rings.reduce((a, b) => (b.length > a.length ? b : a));
    let sumLon = 0, sumLat = 0;
    for (const [lon, lat] of ring) { sumLon += lon; sumLat += lat; }
    const cell = grid.lngLatToCell(sumLon / ring.length, sumLat / ring.length);
    if (!cell) throw new Error('first-perimeter centroid lies outside the grid');
    targetRow = cell.row;
    targetCol = cell.col;
  }
  let ignitionCell: { row: number; col: number } | null = null;
  let bestDistance = Infinity;
  for (let row = 0; row < local.rows; row++) {
    for (let col = 0; col < local.cols; col++) {
      const index = row * local.cols + col;
      if (firstObservedRaster.cells[index] === 0 || !FUEL_BURNABLE[grid.fuel[index]]) continue;
      const distance = (row - targetRow) ** 2 + (col - targetCol) ** 2;
      if (distance < bestDistance) { bestDistance = distance; ignitionCell = { row, col }; }
    }
  }
  if (!ignitionCell) throw new Error('no burnable cell inside the first observed perimeter');

  // 8. Derived artifacts.
  const derivedDir = join(incidentRoot, 'derived');
  mkdirSync(derivedDir, { recursive: true });
  const elevationBytes = Buffer.from(elevationSamples.values.buffer, elevationSamples.values.byteOffset, elevationSamples.values.byteLength);
  writeFileSync(join(derivedDir, 'elevation.f32'), elevationBytes);
  const fuelBytes = Buffer.from(grid.fuel.buffer, grid.fuel.byteOffset, grid.fuel.byteLength);
  writeFileSync(join(derivedDir, 'fuel.u8'), fuelBytes);
  const moisture = new Float32Array(3 * grid.size);
  moisture.fill(nelson.oneHourPct, 0, grid.size);
  moisture.fill(nelson.tenHourPct, grid.size, 2 * grid.size);
  moisture.set(hundredHour, 2 * grid.size);
  const moistureBytes = Buffer.from(moisture.buffer, moisture.byteOffset, moisture.byteLength);
  writeFileSync(join(derivedDir, 'moisture.f32'), moistureBytes);
  const weatherDerived = {
    constant: {
      windSpeedMps: constant.windSpeedMps,
      windFromDeg: constant.windFromDeg,
      relHumidityPct: constant.relHumidityPct,
      airTempC: constant.airTempC,
    },
    reduction: `Hourly Open-Meteo ERA5 archive values at grid centroid (${centroidLat.toFixed(4)},${centroidLon.toFixed(4)}) averaged over [${spec.ignitionTime}, ${new Date(horizonMs).toISOString()}] (${constant.hoursAveraged} hours); wind direction is the speed-weighted vector mean of the FROM direction.`,
    attribution: 'Weather data by Open-Meteo.com (CC-BY-4.0), based on Copernicus ERA5 reanalysis.',
  };
  const weatherDerivedBytes = Buffer.from(`${JSON.stringify(weatherDerived, null, 2)}\n`);
  writeFileSync(join(derivedDir, 'weather.json'), weatherDerivedBytes);

  const acquiredAt = new Date().toISOString();
  const rawRecordsPath = join(incidentRoot, 'raw', 'acquisition.json');
  const previousRaw: Record<string, RawRecord> = existsSync(rawRecordsPath) ? JSON.parse(readFileSync(rawRecordsPath, 'utf8')) : {};
  const rawRecord = (file: string, requestUrl: string, bytes: Buffer, license: string, transformation: string): RawRecord => {
    const existing = previousRaw[file];
    const digest = sha256(bytes);
    if (existing && existing.sha256 === digest) return existing;
    return { path: `raw/${file}`, requestUrl, sha256: digest, bytes: bytes.length, acquiredAt, license, transformation };
  };
  const rawRecords: Record<string, RawRecord> = {
    'elevation_3dep.tif': rawRecord('elevation_3dep.tif', elevationRequest.url, elevationFetch.bytes,
      'USGS 3DEP; U.S. Government work, public domain', 'Verbatim exportImage response bytes.'),
    'fbfm40_lf2016.tif': rawRecord('fbfm40_lf2016.tif', lfUrl, fuelFetch.bytes,
      'LANDFIRE LF2016; U.S. Government work, public domain', 'Verbatim exportImage response bytes (pre-fire LF2016 vintage).'),
    'gridmet_fm100.nc': rawRecord('gridmet_fm100.nc', gridMetUrl, gridMetFetch.bytes,
      'gridMET (University of California Merced), public domain (CC0)', 'Verbatim NCSS NetCDF subset response bytes.'),
    'openmeteo_era5.json': rawRecord('openmeteo_era5.json', weatherUrl, weatherFetch.bytes,
      'Open-Meteo ERA5 archive, CC-BY-4.0 (attribution: Open-Meteo.com)', 'Verbatim archive API JSON response bytes.'),
  };
  writeFileSync(rawRecordsPath, `${JSON.stringify(rawRecords, null, 2)}\n`);

  const artifact = (path: string, bytes: Buffer, record: RawRecord, transformation: string): ReplayInputArtifact => ({
    path,
    sha256: sha256(bytes),
    sourceUrl: record.requestUrl,
    sourceLicense: record.license,
    acquiredAt: record.acquiredAt,
    transformation,
  });

  const manifest: HistoricalReplayManifest = {
    version: 1,
    role: spec.role,
    incidentId: spec.incidentId,
    incidentName: spec.incidentName,
    vegetation: 'Douglas-fir forest',
    region: 'Northern California',
    ignitionTime: spec.ignitionTime,
    ignitionCell,
    replayHorizon: new Date(horizonMs).toISOString(),
    tickMinutes: spec.tickMinutes,
    seed: spec.seed,
    grid: {
      crs: local.crs,
      originX: 0,
      originY: 0,
      rows: local.rows,
      cols: local.cols,
      cellSizeM: spec.cellSizeM,
      bbox: local.bbox,
    },
    inputs: {
      terrain: artifact('derived/elevation.f32', elevationBytes, rawRecords['elevation_3dep.tif'],
        `Little-endian Float32 row-major metres; strict bilinear resample of raw/elevation_3dep.tif via the repo 3DEP provider path (min ${elevationSamples.minM.toFixed(1)} m, max ${elevationSamples.maxM.toFixed(1)} m).`),
      fuel: artifact('derived/fuel.u8', fuelBytes, rawRecords['fbfm40_lf2016.tif'],
        `FBFM40 codes, row-major Uint8; nearest-neighbour resample of raw/fbfm40_lf2016.tif via the repo LANDFIRE applier; ${unknownFuelCells} unknown cells mapped to NB9 (${FBFM.NB9}).`),
      moisture: artifact('derived/moisture.f32', moistureBytes, rawRecords['gridmet_fm100.nc'],
        `Three row-major Float32 planes (1h,10h,100h percent dry mass): 100h bilinear from raw/gridmet_fm100.nc at ignition time (valid day ${new Date(gridMet.validDayMs).toISOString().slice(0, 10)}); 1h=${nelson.oneHourPct.toFixed(3)}%, 10h=${nelson.tenHourPct.toFixed(3)}% uniform from the repo NFDRS4 Nelson port conditioned on 73 h of raw/openmeteo_era5.json ending ${new Date(validHourMs).toISOString()}.`),
      weather: artifact('derived/weather.json', weatherDerivedBytes, rawRecords['openmeteo_era5.json'],
        weatherDerived.reduction),
    },
    observed,
    provenance: {
      source: 'USGS GeoMAC per-incident timestamped fire perimeter archive (via byte-exact Wayback Machine id_ captures)',
      sourceUrl: `https://rmgsc.cr.usgs.gov/outgoing/GeoMAC/2018_fire_data/California/${spec.incidentName.split(' ')[0]}/`,
      datasetUrl: 'https://www.sciencebase.gov/catalog/item/5d810421e4b0c4f70d053c32',
      license: 'U.S. Government work (USGS product); public domain. GeoMAC FGDC metadata: Access_Constraints: None / Use_Constraints: None.',
      licenseUrl: 'https://web.archive.org/web/20161214205227id_/https://rmgsc.cr.usgs.gov/outgoing/GeoMAC/historic_fire_data/perimeters_dd83_METADATA.htm',
      acquiredAt: observedRaw[0].evidenceRecord.acquiredAt,
    },
  };
  validateHistoricalReplayManifest(manifest);
  writeFileSync(join(incidentRoot, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stderr.write(`${spec.dir}: grid ${local.rows}x${local.cols}@${spec.cellSizeM}m, ignition cell (${ignitionCell.row},${ignitionCell.col}), unknown fuel ${unknownFuelCells}, 1h ${nelson.oneHourPct.toFixed(2)}% 10h ${nelson.tenHourPct.toFixed(2)}%\n`);
  return manifest;
}

const evidence = JSON.parse(readFileSync(join(FIXTURE_ROOT, 'evidence', 'acquisition.json'), 'utf8')) as EvidenceAcquisition;
const manifests: HistoricalReplayManifest[] = [];
for (const spec of INCIDENTS) manifests.push(await prepareIncident(spec, evidence));
validateFixtureSeparation(manifests);
writeFileSync(join(FIXTURE_ROOT, 'index.json'), `${JSON.stringify({
  version: 1,
  manifests: INCIDENTS.map((spec) => `${spec.dir}/manifest.json`),
  ratchet: 'ratchet.json',
  evidence: ['evidence/LICENSE.md', 'evidence/acquisition.json', 'evidence/perimeters_dd83_METADATA.htm'],
}, null, 2)}\n`);
process.stderr.write('fixture preparation complete\n');
