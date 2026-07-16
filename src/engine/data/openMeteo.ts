import type { BBox, EnvironmentField, EnvironmentState } from '../types';

const API_URL = 'https://api.open-meteo.com/v1/forecast';
const SAMPLE_SPACING_M = 3_000;
const MAX_LOCATIONS = 100;
const M_PER_DEG_LAT = 111_320;
const FORECAST_HOURS = 7 * 24;
const REQUIRED_VARS = [
  'temperature_2m',
  'relative_humidity_2m',
  'wind_speed_10m',
  'wind_direction_10m',
] as const;

export interface WeatherLattice {
  readonly bbox: BBox;
  readonly rows: number;
  readonly cols: number;
  readonly latitudes: Float64Array;
  readonly longitudes: Float64Array;
}

export interface OpenMeteoForecastData {
  readonly lattice: WeatherLattice;
  readonly hours: number;
  /** Provider-valid instants, retained with the field for manifest provenance. */
  readonly validTimesMs: readonly number[];
  /** Provider current-time instant, retained separately from the forecast timeline. */
  readonly currentTimeMs: number;
  readonly windSpeedMps: Float32Array;
  readonly windFromDeg: Float32Array;
  readonly relHumidityPct: Float32Array;
  readonly airTempC: Float32Array;
}

export interface OpenMeteoAcquisition {
  readonly requestUrl: string;
  readonly requestedAtMs: number;
  readonly retrievedAtMs: number;
  readonly contentType: string;
  readonly rawBytes: ArrayBuffer;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function evenIntervals(spanM: number): number {
  const approximate = Math.max(2, Math.round(spanM / SAMPLE_SPACING_M));
  return approximate % 2 === 0 ? approximate : approximate + 1;
}

/** Edge-inclusive, center-inclusive (odd point counts) lattice near 3 km spacing. */
export function createWeatherLattice(bbox: BBox): WeatherLattice {
  if (
    !Number.isFinite(bbox.north) ||
    !Number.isFinite(bbox.south) ||
    !Number.isFinite(bbox.east) ||
    !Number.isFinite(bbox.west) ||
    bbox.north <= bbox.south ||
    bbox.east <= bbox.west
  ) {
    throw new Error('Open-Meteo requires a finite, non-empty bounding box');
  }

  const midLatRad = (((bbox.north + bbox.south) / 2) * Math.PI) / 180;
  const heightM = (bbox.north - bbox.south) * M_PER_DEG_LAT;
  const widthM = (bbox.east - bbox.west) * M_PER_DEG_LAT * Math.max(Math.cos(midLatRad), 0.01);
  let rowIntervals = evenIntervals(heightM);
  let colIntervals = evenIntervals(widthM);

  // Removing two intervals preserves an exact center point and edge coverage.
  while ((rowIntervals + 1) * (colIntervals + 1) > MAX_LOCATIONS) {
    const rowSpacing = heightM / rowIntervals;
    const colSpacing = widthM / colIntervals;
    if (rowIntervals > 2 && (rowSpacing <= colSpacing || colIntervals === 2)) rowIntervals -= 2;
    else if (colIntervals > 2) colIntervals -= 2;
    else throw new Error('Unable to fit weather lattice within Open-Meteo batch limit');
  }

  const rows = rowIntervals + 1;
  const cols = colIntervals + 1;
  const count = rows * cols;
  const latitudes = new Float64Array(count);
  const longitudes = new Float64Array(count);
  let i = 0;
  for (let row = 0; row < rows; row++) {
    const lat = bbox.south + ((bbox.north - bbox.south) * row) / rowIntervals;
    for (let col = 0; col < cols; col++) {
      latitudes[i] = lat;
      longitudes[i] = bbox.west + ((bbox.east - bbox.west) * col) / colIntervals;
      i++;
    }
  }
  return { bbox: { ...bbox }, rows, cols, latitudes, longitudes };
}

export function buildOpenMeteoUrl(lattice: WeatherLattice): string {
  const params = new URLSearchParams({
    latitude: Array.from(lattice.latitudes, (v) => v.toFixed(6)).join(','),
    longitude: Array.from(lattice.longitudes, (v) => v.toFixed(6)).join(','),
    current: REQUIRED_VARS.join(','),
    hourly: REQUIRED_VARS.join(','),
    wind_speed_unit: 'ms',
    forecast_days: '7',
  });
  return `${API_URL}?${params.toString()}`;
}

function objectAt(parent: JsonObject, key: string, location: number): JsonObject {
  const value = parent[key];
  if (!isObject(value)) throw new Error(`Open-Meteo location ${location} has invalid ${key}`);
  return value;
}

function assertUnits(units: JsonObject, location: number, group: string): void {
  const expected: Record<(typeof REQUIRED_VARS)[number], string> = {
    temperature_2m: '°C',
    relative_humidity_2m: '%',
    wind_speed_10m: 'm/s',
    wind_direction_10m: '°',
  };
  for (const key of REQUIRED_VARS) {
    if (units[key] !== expected[key]) {
      throw new Error(`Open-Meteo location ${location} has unexpected ${group}.${key} unit`);
    }
  }
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Open-Meteo has invalid ${label}`);
  return value;
}

function numericSeries(hourly: JsonObject, key: string, hours: number, location: number): number[] {
  const values = hourly[key];
  if (!Array.isArray(values) || values.length !== hours) {
    throw new Error(`Open-Meteo location ${location} has invalid hourly.${key}`);
  }
  return values.map((value, hour) => finiteNumber(value, `${key}[${hour}]`));
}
function parseTimestamp(value: unknown, location: number, label: string, hourly: boolean): {
  text: string;
  instant: number;
} {
  const pattern = hourly
    ? /^\d{4}-\d{2}-\d{2}T\d{2}:00$/
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new Error(`Open-Meteo location ${location} has invalid ${label}`);
  }
  const instant = Date.parse(`${value}Z`);
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 16) !== value) {
    throw new Error(`Open-Meteo location ${location} has invalid ${label}`);
  }
  return { text: value, instant };
}

function parseHourlyTimeline(value: unknown, location: number): string[] {
  if (!Array.isArray(value) || value.length !== FORECAST_HOURS) {
    throw new Error(`Open-Meteo location ${location} must contain the complete 7-day hourly timeline`);
  }
  let previous = Number.NaN;
  const times: string[] = [];
  for (let hour = 0; hour < value.length; hour++) {
    const parsed = parseTimestamp(value[hour], location, `hourly timestamp ${hour}`, true);
    if (hour > 0 && parsed.instant - previous !== 60 * 60 * 1_000) {
      throw new Error(`Open-Meteo location ${location} has a non-hourly forecast cadence`);
    }
    previous = parsed.instant;
    times.push(parsed.text);
  }
  return times;
}

function assertLocationCoordinates(item: JsonObject, responseIndex: number): void {
  const latitude = finiteNumber(item.latitude, `latitude at location ${responseIndex}`);
  const longitude = finiteNumber(item.longitude, `longitude at location ${responseIndex}`);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error(`Open-Meteo location ${responseIndex} has out-of-range coordinates`);
  }
}


/** Strictly validate and flatten a complete multi-location Open-Meteo response. */
export function parseOpenMeteoResponse(payload: unknown, lattice: WeatherLattice): OpenMeteoForecastData {
  const expectedLocations = lattice.rows * lattice.cols;
  const locations = Array.isArray(payload) ? payload : expectedLocations === 1 ? [payload] : [];
  if (locations.length !== expectedLocations) {
    throw new Error(`Open-Meteo returned ${locations.length} of ${expectedLocations} requested locations`);
  }

  let hours = 0;
  let referenceTimes: string[] | null = null;
  let referenceCurrentTime: string | null = null;
  let referenceCurrentTimeMs = 0;
  // Open-Meteo preserves request order but reports forecast-model grid coordinates.
  // Keep the requested lattice as interpolation geometry and use response order as slot mapping.
  let windSpeedMps!: Float32Array;
  let windFromDeg!: Float32Array;
  let relHumidityPct!: Float32Array;
  let airTempC!: Float32Array;

  for (let location = 0; location < locations.length; location++) {
    const item = locations[location];
    if (!isObject(item)) throw new Error(`Open-Meteo location ${location} is malformed`);
    assertLocationCoordinates(item, location);

    const current = objectAt(item, 'current', location);
    const currentUnits = objectAt(item, 'current_units', location);
    const hourly = objectAt(item, 'hourly', location);
    const hourlyUnits = objectAt(item, 'hourly_units', location);
    assertUnits(currentUnits, location, 'current_units');
    assertUnits(hourlyUnits, location, 'hourly_units');
    const currentTime = parseTimestamp(current.time, location, 'current.time', false);
    const currentSpeed = finiteNumber(current.wind_speed_10m, `current.wind_speed_10m at location ${location}`);
    const currentDirection = finiteNumber(current.wind_direction_10m, `current.wind_direction_10m at location ${location}`);
    const currentHumidity = finiteNumber(current.relative_humidity_2m, `current.relative_humidity_2m at location ${location}`);
    finiteNumber(current.temperature_2m, `current.temperature_2m at location ${location}`);
    if (currentSpeed < 0 || currentDirection < 0 || currentDirection > 360 || currentHumidity < 0 || currentHumidity > 100) {
      throw new Error(`Open-Meteo location ${location} has out-of-range current weather`);
    }

    const times = parseHourlyTimeline(hourly.time, location);
    if (location === 0) {
      referenceTimes = times;
      hours = FORECAST_HOURS;
      const size = expectedLocations * hours;
      windSpeedMps = new Float32Array(size);
      windFromDeg = new Float32Array(size);
      relHumidityPct = new Float32Array(size);
      airTempC = new Float32Array(size);
    } else if (times.length !== hours || times.some((time, i) => time !== referenceTimes![i])) {
      throw new Error(`Open-Meteo location ${location} has a mismatched hourly timeline`);
    }
    const firstHourlyInstant = Date.parse(`${times[0]}Z`);
    const endHourlyInstant = Date.parse(`${times[times.length - 1]}Z`) + 60 * 60 * 1_000;
    if (currentTime.instant < firstHourlyInstant || currentTime.instant >= endHourlyInstant) {
      throw new Error(`Open-Meteo location ${location} has current.time outside the hourly timeline`);
    }
    if (referenceCurrentTime === null) {
      referenceCurrentTime = currentTime.text;
      referenceCurrentTimeMs = currentTime.instant;
    } else if (currentTime.text !== referenceCurrentTime) {
      throw new Error(`Open-Meteo location ${location} has a mismatched current.time`);
    }

    const speed = numericSeries(hourly, 'wind_speed_10m', hours, location);
    const direction = numericSeries(hourly, 'wind_direction_10m', hours, location);
    const humidity = numericSeries(hourly, 'relative_humidity_2m', hours, location);
    const temperature = numericSeries(hourly, 'temperature_2m', hours, location);
    if (
      speed.some((value) => value < 0) ||
      direction.some((value) => value < 0 || value > 360) ||
      humidity.some((value) => value < 0 || value > 100)
    ) {
      throw new Error(`Open-Meteo location ${location} has out-of-range hourly weather`);
    }
    const offset = location * hours;
    for (let hour = 0; hour < hours; hour++) {
      windSpeedMps[offset + hour] = speed[hour];
      windFromDeg[offset + hour] = normalizeDegrees(direction[hour]);
      relHumidityPct[offset + hour] = humidity[hour];
      airTempC[offset + hour] = temperature[hour];
    }
  }

  return { lattice, hours, validTimesMs: referenceTimes!.map((time) => Date.parse(`${time}Z`)), currentTimeMs: referenceCurrentTimeMs, windSpeedMps, windFromDeg, relHumidityPct, airTempC };
}

export function normalizeDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

export function circularLerpDegrees(from: number, to: number, amount: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  return normalizeDegrees(from + delta * amount);
}

/** Lazy forecast field: O(coarse locations) temporal work, O(1) per source sample. */
export class OpenMeteoEnvironmentField implements EnvironmentField {
  readonly mode = 'live' as const;
  private readonly ownedForecast: OpenMeteoForecastData;
  private ownedAcquisition: OpenMeteoAcquisition | null;
  private readonly resolvedWindSpeed: Float32Array;
  private readonly resolvedWindDirection: Float32Array;
  private readonly resolvedHumidity: Float32Array;
  private readonly resolvedTemperature: Float32Array;

  constructor(forecast: OpenMeteoForecastData, acquisition: OpenMeteoAcquisition | null = null) {
    this.ownedForecast = {
      lattice: {
        bbox: { ...forecast.lattice.bbox },
        rows: forecast.lattice.rows,
        cols: forecast.lattice.cols,
        latitudes: forecast.lattice.latitudes.slice(),
        longitudes: forecast.lattice.longitudes.slice(),
      },
      hours: forecast.hours,
      validTimesMs: Object.freeze([...forecast.validTimesMs]),
      currentTimeMs: forecast.currentTimeMs,
      windSpeedMps: forecast.windSpeedMps.slice(),
      windFromDeg: forecast.windFromDeg.slice(),
      relHumidityPct: forecast.relHumidityPct.slice(),
      airTempC: forecast.airTempC.slice(),
    };
    this.ownedAcquisition = acquisition ? Object.freeze({ ...acquisition, rawBytes: acquisition.rawBytes.slice(0) }) : null;
    const count = forecast.lattice.rows * forecast.lattice.cols;
    this.resolvedWindSpeed = new Float32Array(count);
    this.resolvedWindDirection = new Float32Array(count);
    this.resolvedHumidity = new Float32Array(count);
    this.resolvedTemperature = new Float32Array(count);
    this.resolveTick(0);
  }

  /** Defensive inspection snapshot; callers cannot mutate the active field. */
  get forecast(): OpenMeteoForecastData {
    const forecast = this.ownedForecast;
    return {
      lattice: {
        bbox: { ...forecast.lattice.bbox },
        rows: forecast.lattice.rows,
        cols: forecast.lattice.cols,
        latitudes: forecast.lattice.latitudes.slice(),
        longitudes: forecast.lattice.longitudes.slice(),
      },
      hours: forecast.hours,
      validTimesMs: Object.freeze([...forecast.validTimesMs]),
      currentTimeMs: forecast.currentTimeMs,
      windSpeedMps: forecast.windSpeedMps.slice(),
      windFromDeg: forecast.windFromDeg.slice(),
      relHumidityPct: forecast.relHumidityPct.slice(),
      airTempC: forecast.airTempC.slice(),
    };
  }

  /** Defensive inspection snapshot; publication uses `takeAcquisition` to transfer the sole backing. */
  get acquisition(): OpenMeteoAcquisition | null {
    return this.ownedAcquisition ? Object.freeze({ ...this.ownedAcquisition, rawBytes: this.ownedAcquisition.rawBytes.slice(0) }) : null;
  }

  takeAcquisition(): OpenMeteoAcquisition | null {
    const acquisition = this.ownedAcquisition;
    this.ownedAcquisition = null;
    return acquisition;
  }

  resolveTick(simMinutes: number): void {
    const forecast = this.ownedForecast;
    const last = forecast.hours - 1;
    const hour = Math.min(Math.max(simMinutes / 60, 0), last);
    const h0 = Math.floor(hour);
    const h1 = Math.min(h0 + 1, last);
    const amount = hour - h0;
    const count = this.resolvedWindSpeed.length;
    for (let location = 0; location < count; location++) {
      const offset = location * forecast.hours;
      const a = offset + h0;
      const b = offset + h1;
      this.resolvedWindSpeed[location] = forecast.windSpeedMps[a] + (forecast.windSpeedMps[b] - forecast.windSpeedMps[a]) * amount;
      this.resolvedWindDirection[location] = circularLerpDegrees(forecast.windFromDeg[a], forecast.windFromDeg[b], amount);
      this.resolvedHumidity[location] = forecast.relHumidityPct[a] + (forecast.relHumidityPct[b] - forecast.relHumidityPct[a]) * amount;
      this.resolvedTemperature[location] = forecast.airTempC[a] + (forecast.airTempC[b] - forecast.airTempC[a]) * amount;
    }
  }

  sampleInto(lat: number, lng: number, out: EnvironmentState): void {
    const { bbox, rows, cols } = this.ownedForecast.lattice;
    const x = Math.min(Math.max(((lng - bbox.west) / (bbox.east - bbox.west)) * (cols - 1), 0), cols - 1);
    const y = Math.min(Math.max(((lat - bbox.south) / (bbox.north - bbox.south)) * (rows - 1), 0), rows - 1);
    const col0 = Math.min(Math.floor(x), cols - 2);
    const row0 = Math.min(Math.floor(y), rows - 2);
    const row1 = row0 + 1;
    const fx = x - col0;
    const fy = y - row0;
    const sw = row0 * cols + col0;
    const se = sw + 1;
    const nw = row1 * cols + col0;
    const ne = nw + 1;
    out.windSpeedMps = bilinear(this.resolvedWindSpeed, sw, se, nw, ne, fx, fy);
    const southDirection = circularLerpDegrees(this.resolvedWindDirection[sw], this.resolvedWindDirection[se], fx);
    const northDirection = circularLerpDegrees(this.resolvedWindDirection[nw], this.resolvedWindDirection[ne], fx);
    out.windFromDeg = circularLerpDegrees(southDirection, northDirection, fy);
    out.relHumidityPct = bilinear(this.resolvedHumidity, sw, se, nw, ne, fx, fy);
    out.airTempC = bilinear(this.resolvedTemperature, sw, se, nw, ne, fx, fy);
  }
}

function bilinear(values: Float32Array, sw: number, se: number, nw: number, ne: number, fx: number, fy: number): number {
  const south = values[sw] + (values[se] - values[sw]) * fx;
  const north = values[nw] + (values[ne] - values[nw]) * fx;
  return south + (north - south) * fy;
}

export async function fetchOpenMeteoField(
  bbox: BBox,
  options: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<OpenMeteoEnvironmentField> {
  const lattice = createWeatherLattice(bbox);
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 12_000;
  const timer = setTimeout(() => controller.abort(new Error('Open-Meteo request timed out')), timeoutMs);
  const abort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const requestUrl = buildOpenMeteoUrl(lattice);
    const requestedAtMs = Date.now();
    const response = await (options.fetchImpl ?? fetch)(requestUrl, { signal: controller.signal });
    if (!response.ok) throw new Error(`Open-Meteo request failed (${response.status})`);
    if (typeof response.arrayBuffer !== 'function') throw new Error('Open-Meteo response does not expose exact response bytes');
    const rawBytes = await response.arrayBuffer();
    const retrievedAtMs = Date.now();
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
    } catch {
      throw new Error('Open-Meteo response is not valid UTF-8 JSON');
    }
    return new OpenMeteoEnvironmentField(parseOpenMeteoResponse(payload, lattice), {
      requestUrl,
      requestedAtMs,
      retrievedAtMs,
      contentType: response.headers?.get('content-type') ?? 'application/json',
      rawBytes,
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Open-Meteo request timed out or was cancelled');
    throw error instanceof Error ? error : new Error('Open-Meteo request failed');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
