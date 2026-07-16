import type { BBox, EnvironmentField, EnvironmentState } from '../types';
import { ConstantEnvironmentField } from '../types';
import { OpenMeteoEnvironmentField, type OpenMeteoForecastData } from './openMeteo';
import { canonicalJson } from './runManifest';

const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

type WeatherProviderId = 'manual-environment' | 'captured-environment' | 'open-meteo-forecast';

interface ConstantWeatherProfile {
  readonly schemaVersion: 1;
  readonly kind: 'constant';
  readonly providerId: 'manual-environment' | 'captured-environment';
  readonly state: EnvironmentState;
}

interface ForecastWeatherProfile {
  readonly schemaVersion: 1;
  readonly kind: 'open-meteo';
  readonly providerId: 'open-meteo-forecast';
  readonly lattice: {
    readonly bbox: BBox;
    readonly rows: number;
    readonly cols: number;
    readonly latitudes: readonly number[];
    readonly longitudes: readonly number[];
  };
  readonly hours: number;
  readonly currentTimeMs: number;
  readonly validTimesMs: readonly number[];
  readonly windSpeedMps: readonly number[];
  readonly windFromDeg: readonly number[];
  readonly relHumidityPct: readonly number[];
  readonly airTempC: readonly number[];
}

type WeatherProfile = ConstantWeatherProfile | ForecastWeatherProfile;

export interface DecodedWeatherProfile {
  readonly field: EnvironmentField;
  readonly providerId: WeatherProviderId;
  readonly currentTimeMs: number | null;
  readonly validTimesMs: readonly number[];
}

export class WeatherProfileError extends Error {
  constructor(detail: string) {
    super(`NORMALIZED WEATHER INVALID: ${detail}`);
    this.name = 'WeatherProfileError';
  }
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WeatherProfileError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new WeatherProfileError(`${label} has unsupported or missing fields`);
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new WeatherProfileError(`${label} must be finite`);
  return value;
}

function integer(value: unknown, label: string): number {
  const output = finite(value, label);
  if (!Number.isSafeInteger(output)) throw new WeatherProfileError(`${label} must be a safe integer`);
  return output;
}

function state(value: unknown, label: string): EnvironmentState {
  const source = record(value, label);
  exactKeys(source, ['windSpeedMps', 'windFromDeg', 'relHumidityPct', 'airTempC'], label);
  const output = {
    windSpeedMps: finite(source.windSpeedMps, `${label}.windSpeedMps`),
    windFromDeg: finite(source.windFromDeg, `${label}.windFromDeg`),
    relHumidityPct: finite(source.relHumidityPct, `${label}.relHumidityPct`),
    airTempC: finite(source.airTempC, `${label}.airTempC`),
  };
  if (output.windSpeedMps < 0 || output.windSpeedMps > 150 || output.windFromDeg < 0 || output.windFromDeg >= 360
    || output.relHumidityPct < 0 || output.relHumidityPct > 100 || output.airTempC < -100 || output.airTempC > 70) {
    throw new WeatherProfileError(`${label} contains out-of-domain weather`);
  }
  return output;
}

function numericArray(value: unknown, length: number, label: string, valid: (item: number) => boolean): number[] {
  if (!Array.isArray(value) || value.length !== length) throw new WeatherProfileError(`${label} length is invalid`);
  return value.map((item, index) => {
    const parsed = finite(item, `${label}[${index}]`);
    if (!valid(parsed)) throw new WeatherProfileError(`${label}[${index}] is out of domain`);
    return parsed;
  });
}

function exactEnvironment(a: EnvironmentState, b: EnvironmentState): boolean {
  return a.windSpeedMps === b.windSpeedMps && a.windFromDeg === b.windFromDeg && a.relHumidityPct === b.relHumidityPct && a.airTempC === b.airTempC;
}

function exactBbox(a: BBox, b: BBox): boolean {
  return a.west === b.west && a.south === b.south && a.east === b.east && a.north === b.north;
}

export function encodeNormalizedWeather(field: EnvironmentField, providerId: WeatherProviderId, constantState: EnvironmentState): ArrayBuffer {
  let profile: WeatherProfile;
  if (field instanceof OpenMeteoEnvironmentField) {
    if (providerId !== 'open-meteo-forecast') throw new WeatherProfileError('live field provider identity is inconsistent');
    const forecast = field.forecast;
    profile = {
      schemaVersion: 1,
      kind: 'open-meteo',
      providerId,
      lattice: {
        bbox: { ...forecast.lattice.bbox },
        rows: forecast.lattice.rows,
        cols: forecast.lattice.cols,
        latitudes: [...forecast.lattice.latitudes],
        longitudes: [...forecast.lattice.longitudes],
      },
      hours: forecast.hours,
      currentTimeMs: forecast.currentTimeMs,
      validTimesMs: [...forecast.validTimesMs],
      windSpeedMps: [...forecast.windSpeedMps],
      windFromDeg: [...forecast.windFromDeg],
      relHumidityPct: [...forecast.relHumidityPct],
      airTempC: [...forecast.airTempC],
    };
  } else {
    if (providerId !== 'manual-environment' && providerId !== 'captured-environment') throw new WeatherProfileError('constant field provider identity is inconsistent');
    profile = { schemaVersion: 1, kind: 'constant', providerId, state: { ...constantState } };
  }
  return encoder.encode(canonicalJson(profile)).buffer as ArrayBuffer;
}

export function decodeNormalizedWeather(bytes: ArrayBuffer, expectedBbox: BBox, expectedEnvironment: EnvironmentState, expectedProviderId: string): DecodedWeatherProfile {
  let text: string;
  let parsed: unknown;
  try {
    text = decoder.decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    throw new WeatherProfileError('artifact is not valid UTF-8 JSON');
  }
  if (canonicalJson(parsed) !== text) throw new WeatherProfileError('artifact is not canonical JSON');
  const source = record(parsed, 'weather');
  if (source.schemaVersion !== 1) throw new WeatherProfileError('schema version is unsupported');
  if (source.kind === 'constant') {
    exactKeys(source, ['schemaVersion', 'kind', 'providerId', 'state'], 'weather');
    if ((source.providerId !== 'manual-environment' && source.providerId !== 'captured-environment') || source.providerId !== expectedProviderId) throw new WeatherProfileError('constant provider identity is inconsistent');
    const parsedState = state(source.state, 'weather.state');
    if (!exactEnvironment(parsedState, expectedEnvironment)) throw new WeatherProfileError('constant state does not match recorded configuration');
    return { field: new ConstantEnvironmentField(parsedState), providerId: source.providerId, currentTimeMs: null, validTimesMs: Object.freeze([]) };
  }
  exactKeys(source, ['schemaVersion', 'kind', 'providerId', 'lattice', 'hours', 'currentTimeMs', 'validTimesMs', 'windSpeedMps', 'windFromDeg', 'relHumidityPct', 'airTempC'], 'weather');
  if (source.kind !== 'open-meteo' || source.providerId !== 'open-meteo-forecast' || source.providerId !== expectedProviderId) throw new WeatherProfileError('forecast kind or provider identity is inconsistent');
  const lattice = record(source.lattice, 'weather.lattice');
  exactKeys(lattice, ['bbox', 'rows', 'cols', 'latitudes', 'longitudes'], 'weather.lattice');
  const bboxSource = record(lattice.bbox, 'weather.lattice.bbox');
  exactKeys(bboxSource, ['west', 'south', 'east', 'north'], 'weather.lattice.bbox');
  const bbox = {
    west: finite(bboxSource.west, 'weather.lattice.bbox.west'),
    south: finite(bboxSource.south, 'weather.lattice.bbox.south'),
    east: finite(bboxSource.east, 'weather.lattice.bbox.east'),
    north: finite(bboxSource.north, 'weather.lattice.bbox.north'),
  };
  if (!exactBbox(bbox, expectedBbox)) throw new WeatherProfileError('forecast bbox does not match simulation geometry');
  const rows = integer(lattice.rows, 'weather.lattice.rows');
  const cols = integer(lattice.cols, 'weather.lattice.cols');
  const hours = integer(source.hours, 'weather.hours');
  if (rows < 2 || cols < 2 || rows * cols > 100 || hours < 2 || hours > 7 * 24) throw new WeatherProfileError('forecast dimensions exceed supported bounds');
  const locations = rows * cols;
  const latitudes = numericArray(lattice.latitudes, locations, 'weather.lattice.latitudes', (item) => item >= -90 && item <= 90);
  const longitudes = numericArray(lattice.longitudes, locations, 'weather.lattice.longitudes', (item) => item >= -180 && item <= 180);
  for (let row = 0; row < rows; row++) {
    const expectedLatitude = bbox.south + (row / (rows - 1)) * (bbox.north - bbox.south);
    for (let col = 0; col < cols; col++) {
      const index = row * cols + col;
      const expectedLongitude = bbox.west + (col / (cols - 1)) * (bbox.east - bbox.west);
      if (Math.abs(latitudes[index] - expectedLatitude) > 1e-12 || Math.abs(longitudes[index] - expectedLongitude) > 1e-12) throw new WeatherProfileError('forecast lattice coordinates are not canonical');
    }
  }
  if (!Array.isArray(source.validTimesMs) || source.validTimesMs.length !== hours) throw new WeatherProfileError('forecast timeline length is invalid');
  const validTimesMs = source.validTimesMs.map((item, index) => integer(item, `weather.validTimesMs[${index}]`));
  if (validTimesMs.some((item, index) => index > 0 && item - validTimesMs[index - 1] !== 3_600_000)) throw new WeatherProfileError('forecast timeline is not strictly hourly');
  const currentTimeMs = integer(source.currentTimeMs, 'weather.currentTimeMs');
  if (currentTimeMs < validTimesMs[0] || currentTimeMs >= validTimesMs[validTimesMs.length - 1] + 3_600_000) throw new WeatherProfileError('current valid instant is outside forecast timeline');
  const length = locations * hours;
  const windSpeedMps = numericArray(source.windSpeedMps, length, 'weather.windSpeedMps', (item) => item >= 0 && item <= 150);
  const windFromDeg = numericArray(source.windFromDeg, length, 'weather.windFromDeg', (item) => item >= 0 && item < 360);
  const relHumidityPct = numericArray(source.relHumidityPct, length, 'weather.relHumidityPct', (item) => item >= 0 && item <= 100);
  const airTempC = numericArray(source.airTempC, length, 'weather.airTempC', (item) => item >= -100 && item <= 70);
  const forecast: OpenMeteoForecastData = {
    lattice: { bbox, rows, cols, latitudes: new Float64Array(latitudes), longitudes: new Float64Array(longitudes) },
    hours,
    currentTimeMs,
    validTimesMs: Object.freeze(validTimesMs),
    windSpeedMps: new Float32Array(windSpeedMps),
    windFromDeg: new Float32Array(windFromDeg),
    relHumidityPct: new Float32Array(relHumidityPct),
    airTempC: new Float32Array(airTempC),
  };
  return { field: new OpenMeteoEnvironmentField(forecast), providerId: 'open-meteo-forecast', currentTimeMs, validTimesMs: Object.freeze(validTimesMs) };
}
