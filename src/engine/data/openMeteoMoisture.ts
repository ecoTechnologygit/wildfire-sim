import type { BBox } from '../types';
import { createWeatherLattice, type WeatherLattice } from './openMeteo';
import type { NelsonWeatherHour } from './nelson';

export const NBM_MODEL = 'ncep_nbm_conus';
export const NBM_API_URL = 'https://api.open-meteo.com/v1/forecast';
export const NBM_FRESH_MS = 2 * 60 * 60 * 1000;
const VARIABLES = ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'shortwave_radiation'] as const;
type ObjectValue = Record<string, unknown>;

export interface NbmDecoded {
  readonly lattice: WeatherLattice;
  readonly timesMs: readonly number[];
  /** point-major, then time */
  readonly weather: readonly NelsonWeatherHour[];
}
export interface NbmRequest { readonly url: string; readonly validHourMs: number; readonly startHourMs: number; readonly lattice: WeatherLattice }

export function latestCompleteUtcHour(nowMs = Date.now()): number { return Math.floor(nowMs / 3600000) * 3600000 - 3600000; }
export function buildNbmRequest(bbox: BBox, validHourMs = latestCompleteUtcHour()): NbmRequest {
  const lattice = createWeatherLattice(bbox); const startHourMs = validHourMs - 72 * 3600000;
  const params = new URLSearchParams({ latitude: Array.from(lattice.latitudes, (v) => v.toFixed(6)).join(','), longitude: Array.from(lattice.longitudes, (v) => v.toFixed(6)).join(','), hourly: VARIABLES.join(','), models: NBM_MODEL, timezone: 'UTC', start_hour: new Date(startHourMs).toISOString().slice(0, 13) + ':00', end_hour: new Date(validHourMs).toISOString().slice(0, 13) + ':00' });
  return { url: `${NBM_API_URL}?${params}`, validHourMs, startHourMs, lattice };
}
function object(value: unknown, label: string): ObjectValue { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Open-Meteo NBM ${label} is malformed`); return value as ObjectValue; }
function number(value: unknown, label: string): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Open-Meteo NBM ${label} is invalid`); return value; }

/** Parse the exact response bytes, requiring a complete, shared 73-hour UTC timeline. */
export function decodeNbmBytes(bytes: ArrayBuffer, request: NbmRequest): NbmDecoded {
  let payload: unknown; try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error('Open-Meteo NBM response is not valid UTF-8 JSON'); }
  const count = request.lattice.rows * request.lattice.cols; const members = Array.isArray(payload) ? payload : count === 1 ? [payload] : [];
  if (members.length !== count) throw new Error(`Open-Meteo NBM returned ${members.length} of ${count} lattice points`);
  const weather: NelsonWeatherHour[] = []; let referenceTimes: number[] | null = null;
  for (let point = 0; point < count; point++) {
    const member = object(members[point], `point ${point}`); const lat = number(member.latitude, `point ${point} latitude`); const lon = number(member.longitude, `point ${point} longitude`);
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new Error(`Open-Meteo NBM point ${point} coordinates are invalid`);
    const hourly = object(member.hourly, `point ${point} hourly`); const unit = object(member.hourly_units, `point ${point} hourly_units`);
    const expectedUnits: Record<(typeof VARIABLES)[number], string> = { temperature_2m: '°C', relative_humidity_2m: '%', precipitation: 'mm', shortwave_radiation: 'W/m²' };
    for (const variable of VARIABLES) if (unit[variable] !== expectedUnits[variable]) throw new Error(`Open-Meteo NBM point ${point} ${variable} unit is invalid`);
    if (!Array.isArray(hourly.time) || hourly.time.length !== 73) throw new Error(`Open-Meteo NBM point ${point} is missing the complete 72-hour history`);
    const times = hourly.time.map((value, hour) => { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(value)) throw new Error(`Open-Meteo NBM point ${point} timestamp ${hour} is invalid`); const ms = Date.parse(`${value}Z`); if (ms !== request.startHourMs + hour * 3600000) throw new Error(`Open-Meteo NBM point ${point} has a missing or unexpected UTC hour`); return ms; });
    if (referenceTimes && times.some((time, i) => time !== referenceTimes![i])) throw new Error(`Open-Meteo NBM point ${point} timeline differs`); referenceTimes ??= times;
    const arrays = VARIABLES.map((variable) => { const values = hourly[variable]; if (!Array.isArray(values) || values.length !== 73) throw new Error(`Open-Meteo NBM point ${point} ${variable} is incomplete`); return values.map((v, hour) => number(v, `point ${point} ${variable}[${hour}]`)); });
    for (let hour = 0; hour < 73; hour++) { const [temperature, humidity, precipitation, radiation] = arrays.map((v) => v[hour]); if (temperature < -80 || temperature > 60 || humidity < 0 || humidity > 100 || precipitation < 0 || precipitation > 300 || radiation < 0 || radiation > 1400) throw new Error(`Open-Meteo NBM point ${point} source variables are outside accepted ranges`); weather.push({ airTempC: temperature, relativeHumidityPct: humidity, precipitationMm: precipitation, shortwaveWm2: radiation }); }
  }
  return { lattice: request.lattice, timesMs: referenceTimes!, weather };
}
