import type { BBox } from '../types';
import { targetCellCenter } from './bilinear';
import { createWeatherLattice, type WeatherLattice } from './openMeteo';
import { assertConus } from './gridmet';
import type { NelsonWeatherHour } from './nelson';

export const NBM_MODEL = 'ncep_nbm_conus';
export const NBM_API_URL = 'https://api.open-meteo.com/v1/forecast';
export const NBM_FRESH_MS = 2 * 60 * 60 * 1000;
const HOUR_MS = 3_600_000;
// NBM CONUS is a 2.5 km grid. These are half a native cell at 49.4°N
// (the worst longitude conversion in the source domain), plus 1e-4° for the
// Open-Meteo coordinate serialization envelope. A full-cell displacement fails.
export const NBM_LAT_SNAP_TOLERANCE_DEGREES = 2.5 / 2 / 111.32 + 0.0001;
export const NBM_LON_SNAP_TOLERANCE_DEGREES = 2.5 / 2 / (111.32 * Math.cos(49.4 * Math.PI / 180)) + 0.0001;
const VARIABLES = ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'shortwave_radiation'] as const;
type ObjectValue = Record<string, unknown>;

export interface NbmDecoded { readonly lattice: WeatherLattice; readonly timesMs: readonly number[]; /** point-major, then time */ readonly weather: readonly NelsonWeatherHour[] }
export interface NbmRequest { readonly url: string; readonly validHourMs: number; readonly startHourMs: number; readonly lattice: WeatherLattice; readonly targetCellCenters?: Float64Array }

export function latestCompleteUtcHour(nowMs = Date.now()): number { if (!Number.isFinite(nowMs)) throw new Error('Open-Meteo NBM current time is invalid'); return Math.floor(nowMs / HOUR_MS) * HOUR_MS - HOUR_MS; }
export function buildNbmRequest(bbox: BBox, validHourMs = latestCompleteUtcHour(), targetShape?: { readonly rows: number; readonly cols: number }): NbmRequest {
  assertConus(bbox);
  if (!Number.isSafeInteger(validHourMs) || validHourMs % HOUR_MS !== 0) throw new Error('Open-Meteo NBM valid time must be a finite complete UTC hour');
  const lattice = createWeatherLattice(bbox);
  const startHourMs = validHourMs - 72 * HOUR_MS;
  const params = new URLSearchParams({
    latitude: Array.from(lattice.latitudes, (value) => value.toFixed(6)).join(','),
    longitude: Array.from(lattice.longitudes, (value) => value.toFixed(6)).join(','),
    hourly: VARIABLES.join(','),
    models: NBM_MODEL,
    timezone: 'UTC',
    start_hour: new Date(startHourMs).toISOString().slice(0, 13) + ':00',
    end_hour: new Date(validHourMs).toISOString().slice(0, 13) + ':00',
  });
  let targetCellCenters: Float64Array | undefined;
  if (targetShape) {
    if (!Number.isSafeInteger(targetShape.rows) || targetShape.rows < 1 || !Number.isSafeInteger(targetShape.cols) || targetShape.cols < 1) throw new Error('Open-Meteo NBM target shape is invalid');
    targetCellCenters = new Float64Array(targetShape.rows * targetShape.cols * 2);
    for (let row = 0; row < targetShape.rows; row++) for (let col = 0; col < targetShape.cols; col++) {
      const [longitude, latitude] = targetCellCenter(bbox, targetShape.rows, targetShape.cols, row, col);
      const offset = (row * targetShape.cols + col) * 2;
      targetCellCenters[offset] = longitude;
      targetCellCenters[offset + 1] = latitude;
    }
  }
  return { url: `${NBM_API_URL}?${params}`, validHourMs, startHourMs, lattice, targetCellCenters };
}
function object(value: unknown, label: string): ObjectValue { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Open-Meteo NBM ${label} is malformed`); return value as ObjectValue; }
function finiteNumber(value: unknown, label: string): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Open-Meteo NBM ${label} is invalid`); return value; }

/** Parse exact response bytes and validate the ordered, one-to-one snapped grid. */
export function decodeNbmBytes(bytes: ArrayBuffer, request: NbmRequest): NbmDecoded {
  let payload: unknown; try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error('Open-Meteo NBM response is not valid UTF-8 JSON'); }
  const count = request.lattice.rows * request.lattice.cols; const members = Array.isArray(payload) ? payload : count === 1 ? [payload] : [];
  if (members.length !== count) throw new Error(`Open-Meteo NBM returned ${members.length} of ${count} lattice points`);
  const weather: NelsonWeatherHour[] = []; let referenceTimes: number[] | null = null; const returnedLat = new Float64Array(count); const returnedLon = new Float64Array(count); const coordinateKeys = new Set<string>();
  for (let point = 0; point < count; point++) {
    const member = object(members[point], `point ${point}`); const latitude = finiteNumber(member.latitude, `point ${point} latitude`); const longitude = finiteNumber(member.longitude, `point ${point} longitude`);
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || Math.abs(latitude - request.lattice.latitudes[point]) > NBM_LAT_SNAP_TOLERANCE_DEGREES + 1e-12 || Math.abs(longitude - request.lattice.longitudes[point]) > NBM_LON_SNAP_TOLERANCE_DEGREES + 1e-12) throw new Error(`Open-Meteo NBM point ${point} coordinates do not match the requested NBM slot within the 2.5 km half-cell snapping envelope`);
    const key = `${latitude.toFixed(7)},${longitude.toFixed(7)}`; if (coordinateKeys.has(key)) throw new Error('Open-Meteo NBM returned duplicate snapped coordinates'); coordinateKeys.add(key); returnedLat[point] = latitude; returnedLon[point] = longitude;
    const hourly = object(member.hourly, `point ${point} hourly`); const unit = object(member.hourly_units, `point ${point} hourly_units`); const expectedUnits: Record<(typeof VARIABLES)[number], string> = { temperature_2m: '°C', relative_humidity_2m: '%', precipitation: 'mm', shortwave_radiation: 'W/m²' };
    for (const variable of VARIABLES) if (unit[variable] !== expectedUnits[variable]) throw new Error(`Open-Meteo NBM point ${point} ${variable} unit is invalid`);
    if (!Array.isArray(hourly.time) || hourly.time.length !== 73) throw new Error(`Open-Meteo NBM point ${point} is missing the complete 72-hour history`);
    const times = hourly.time.map((value, hour) => { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(value)) throw new Error(`Open-Meteo NBM point ${point} timestamp ${hour} is invalid`); const ms = Date.parse(`${value}Z`); if (!Number.isFinite(ms) || ms !== request.startHourMs + hour * HOUR_MS) throw new Error(`Open-Meteo NBM point ${point} has a missing, duplicate, or unexpected UTC hour`); return ms; });
    if (referenceTimes && times.some((time, index) => time !== referenceTimes![index])) throw new Error(`Open-Meteo NBM point ${point} timeline differs`); referenceTimes ??= times;
    const arrays = VARIABLES.map((variable) => { const values = hourly[variable]; if (!Array.isArray(values) || values.length !== 73) throw new Error(`Open-Meteo NBM point ${point} ${variable} is incomplete`); return values.map((value, hour) => finiteNumber(value, `point ${point} ${variable}[${hour}]`)); });
    for (let hour = 0; hour < 73; hour++) { const [temperature, humidity, precipitation, radiation] = arrays.map((values) => values[hour]); if (temperature < -60 || temperature > 60 || humidity < 0.1 || humidity > 100 || precipitation < 0 || precipitation > 300 || radiation < 0 || radiation > 1400) throw new Error(`Open-Meteo NBM point ${point} source variables are outside accepted ranges`); weather.push({ airTempC: temperature, relativeHumidityPct: humidity, precipitationMm: precipitation, shortwaveWm2: radiation }); }
  }
  // The returned NBM coordinates must themselves form one regular south-first,
  // west-first lattice; assignment by array position alone is not accepted.
  const { rows, cols } = request.lattice; for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) { const point = row * cols + col; if (returnedLat[point] !== returnedLat[row * cols] || returnedLon[point] !== returnedLon[col]) throw new Error('Open-Meteo NBM returned coordinates do not form the requested ordered lattice'); }
  const latStep = returnedLat[cols] - returnedLat[0]; const lonStep = returnedLon[1] - returnedLon[0]; if (!(latStep > 0) || !(lonStep > 0)) throw new Error('Open-Meteo NBM returned lattice orientation is invalid');
  for (let row = 1; row < rows; row++) if (Math.abs((returnedLat[row * cols] - returnedLat[(row - 1) * cols]) - latStep) > 1e-7) throw new Error('Open-Meteo NBM returned latitude axis is irregular');
  for (let col = 1; col < cols; col++) if (Math.abs((returnedLon[col] - returnedLon[col - 1]) - lonStep) > 1e-7) throw new Error('Open-Meteo NBM returned longitude axis is irregular');
  const lattice: WeatherLattice = { rows, cols, latitudes: returnedLat, longitudes: returnedLon, bbox: { west: returnedLon[0], east: returnedLon[cols - 1], south: returnedLat[0], north: returnedLat[(rows - 1) * cols] } };
  if (request.targetCellCenters) {
    for (let offset = 0; offset < request.targetCellCenters.length; offset += 2) {
      const longitude = request.targetCellCenters[offset]; const latitude = request.targetCellCenters[offset + 1];
      if (longitude < lattice.bbox.west || longitude > lattice.bbox.east || latitude < lattice.bbox.south || latitude > lattice.bbox.north) throw new Error(`1-hour Open-Meteo NBM/NFDRS4 Nelson and 10-hour Open-Meteo NBM/NFDRS4 Nelson returned lattice does not cover target cell center ${offset / 2}`);
    }
  }
  return { lattice, timesMs: referenceTimes!, weather };
}
