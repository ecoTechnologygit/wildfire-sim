import { describe, expect, it, vi } from 'vitest';
import {
  OpenMeteoEnvironmentField,
  buildOpenMeteoUrl,
  circularLerpDegrees,
  fetchOpenMeteoField,
  createWeatherLattice,
  parseOpenMeteoResponse,
  type OpenMeteoForecastData,
  type WeatherLattice,
} from '../data/openMeteo';
import type { BBox, EnvironmentState } from '../types';

const BBOX: BBox = {
  south: 39.708101329500536,
  north: 39.81589867049946,
  west: -121.67511593233402,
  east: -121.53488406766598,
};
// Recorded from the production default-bbox request on 2026-07-11. Open-Meteo
// reports forecast-model grid coordinates, including duplicate snapped cells.
const DEFAULT_SNAPPED_COORDINATES = [
  [39.713154, -121.66141], [39.720146, -121.62755], [39.701065, -121.5846],
  [39.701065, -121.5846], [39.708042, -121.550735], [39.739204, -121.67051],
  [39.746197, -121.63663], [39.727127, -121.59367], [39.734108, -121.55979],
  [39.741077, -121.52592], [39.76524, -121.67963], [39.746197, -121.63663],
  [39.753178, -121.60275], [39.76016, -121.56886], [39.767128, -121.53497],
  [39.79128, -121.688736], [39.798283, -121.65485], [39.77923, -121.61184],
  [39.78621, -121.577934], [39.79318, -121.54402], [39.824333, -121.663956],
  [39.83133, -121.630035], [39.81227, -121.58702], [39.78621, -121.577934],
  [39.81924, -121.5531],
] as const;
interface TestResponseLocation {
  latitude: number;
  longitude: number;
  current_units: Record<string, unknown>;
  current: Record<string, unknown>;
  hourly_units: Record<string, unknown>;
  hourly: {
    time: string[];
    temperature_2m: number[];
    relative_humidity_2m: number[];
    wind_speed_10m: number[];
    wind_direction_10m: number[];
  };
}


function responseLocation(
  latitude: number,
  longitude: number,
  hours = 168,
  overrides: Partial<TestResponseLocation> = {},
): TestResponseLocation {
  return {
    latitude,
    longitude,
    current_units: {
      time: 'iso8601', interval: 'seconds', temperature_2m: '°C', relative_humidity_2m: '%',
      wind_speed_10m: 'm/s', wind_direction_10m: '°',
    },
    current: {
      time: '2026-07-11T00:00', interval: 900, temperature_2m: 20,
      relative_humidity_2m: 40, wind_speed_10m: 4, wind_direction_10m: 350,
    },
    hourly_units: {
      time: 'iso8601', temperature_2m: '°C', relative_humidity_2m: '%',
      wind_speed_10m: 'm/s', wind_direction_10m: '°',
    },
    hourly: {
      time: Array.from({ length: hours }, (_, hour) => new Date(Date.UTC(2026, 6, 11, hour)).toISOString().slice(0, 16)),
      temperature_2m: Array.from({ length: hours }, (_, hour) => 20 + hour * 10),
      relative_humidity_2m: Array.from({ length: hours }, (_, hour) => hour === 0 ? 40 : 60),
      wind_speed_10m: Array.from({ length: hours }, (_, hour) => 4 + hour * 4),
      wind_direction_10m: Array.from({ length: hours }, (_, hour) => hour === 0 ? 350 : 10),
    },
    ...overrides,
  };
}

function completeResponse(lattice: WeatherLattice): TestResponseLocation[] {
  return Array.from({ length: lattice.rows * lattice.cols }, (_, location) =>
    responseLocation(lattice.latitudes[location], lattice.longitudes[location]));
}

function syntheticForecast(
  lattice: WeatherLattice,
  hours: number,
  value: (location: number, hour: number) => EnvironmentState,
): OpenMeteoForecastData {
  const size = lattice.rows * lattice.cols * hours;
  const windSpeedMps = new Float32Array(size);
  const windFromDeg = new Float32Array(size);
  const relHumidityPct = new Float32Array(size);
  const airTempC = new Float32Array(size);
  for (let location = 0; location < lattice.rows * lattice.cols; location++) {
    for (let hour = 0; hour < hours; hour++) {
      const offset = location * hours + hour;
      const env = value(location, hour);
      windSpeedMps[offset] = env.windSpeedMps;
      windFromDeg[offset] = env.windFromDeg;
      relHumidityPct[offset] = env.relHumidityPct;
      airTempC[offset] = env.airTempC;
    }
  }
  return { lattice, hours, validTimesMs: Array.from({ length: hours }, (_, hour) => hour * 3_600_000), currentTimeMs: 0, windSpeedMps, windFromDeg, relHumidityPct, airTempC };
}

describe('Open-Meteo lattice and request', () => {
  it('generates a dynamic edge/center-inclusive ~3 km lattice and caps batches at 100', () => {
    const lattice = createWeatherLattice(BBOX);
    expect(lattice.rows).toBe(5);
    expect(lattice.cols).toBe(5);
    expect(lattice.latitudes[0]).toBe(BBOX.south);
    expect(lattice.longitudes[0]).toBe(BBOX.west);
    expect(lattice.latitudes[12]).toBeCloseTo((BBOX.south + BBOX.north) / 2);
    expect(lattice.longitudes[12]).toBeCloseTo((BBOX.west + BBOX.east) / 2);
    expect(lattice.latitudes[24]).toBe(BBOX.north);
    expect(lattice.longitudes[24]).toBe(BBOX.east);

    const large = createWeatherLattice({ south: 35, north: 36, west: -122, east: -120 });
    expect(large.rows * large.cols).toBeLessThanOrEqual(100);
    expect(large.rows % 2).toBe(1);
    expect(large.cols % 2).toBe(1);
  });

  it('builds one batched current plus 7-day hourly request with explicit units', () => {
    const lattice = createWeatherLattice(BBOX);
    const url = new URL(buildOpenMeteoUrl(lattice));
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast');
    expect(url.searchParams.get('latitude')?.split(',')).toHaveLength(25);
    expect(url.searchParams.get('longitude')?.split(',')).toHaveLength(25);
    expect(url.searchParams.get('current')).toBe('temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m');
    expect(url.searchParams.get('hourly')).toBe('temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m');
    expect(url.searchParams.get('wind_speed_unit')).toBe('ms');
    expect(url.searchParams.get('forecast_days')).toBe('7');
  });

  it('uses a single fetch and aborts a stalled request at the timeout', async () => {
    const lattice = createWeatherLattice(BBOX);
    const payload = completeResponse(lattice);
    const exactText = ` ${JSON.stringify(payload)}
`;
    const successfulFetch = vi.fn(async () => new Response(exactText, { status: 200, headers: { 'content-type': 'application/json' } }));
    const field = await fetchOpenMeteoField(BBOX, { fetchImpl: successfulFetch as typeof fetch, timeoutMs: 100 });
    const inspection = field.acquisition!;
    new Uint8Array(inspection.rawBytes)[0] ^= 0xff;
    expect(new TextDecoder().decode(field.acquisition!.rawBytes)).toBe(exactText);
    const transferred = field.takeAcquisition()!;
    expect(new TextDecoder().decode(transferred.rawBytes)).toBe(exactText);
    expect(field.acquisition).toBeNull();
    expect(successfulFetch).toHaveBeenCalledTimes(1);

    const stalledFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    }));
    await expect(fetchOpenMeteoField(BBOX, {
      fetchImpl: stalledFetch as typeof fetch,
      timeoutMs: 5,
    })).rejects.toThrow(/timed out/);
    expect(stalledFetch).toHaveBeenCalledTimes(1);
  });
});

describe('Open-Meteo validation', () => {
  it('maps validated m/s, meteorological from-degrees, RH %, and °C series', () => {

    const lattice = createWeatherLattice(BBOX);
    const parsed = parseOpenMeteoResponse(completeResponse(lattice), lattice);
    expect(parsed.hours).toBe(168);
    expect(parsed.currentTimeMs).toBe(Date.UTC(2026, 6, 11));
    expect(parsed.validTimesMs).toEqual(Array.from({ length: 168 }, (_, hour) => Date.UTC(2026, 6, 11, hour)));
    expect(Array.from(parsed.windSpeedMps.slice(0, 2))).toEqual([4, 8]);
    expect(Array.from(parsed.windFromDeg.slice(0, 2))).toEqual([350, 10]);
    expect(Array.from(parsed.relHumidityPct.slice(0, 2))).toEqual([40, 60]);
    expect(Array.from(parsed.airTempC.slice(0, 2))).toEqual([20, 30]);
  });

  it('rejects partial batches and malformed series', () => {
    const lattice = createWeatherLattice(BBOX);
    expect(() => parseOpenMeteoResponse(completeResponse(lattice).slice(1), lattice)).toThrow(/24 of 25/);

    const malformed = completeResponse(lattice);
    const original = malformed[4].hourly;
    malformed[4] = responseLocation(lattice.latitudes[4], lattice.longitudes[4], 168, {
      hourly: { ...original, temperature_2m: [20] },
    });
    expect(() => parseOpenMeteoResponse(malformed, lattice)).toThrow(/hourly/);
  });

  it('rejects invalid timestamps, non-hourly cadence, truncated horizons, and mismatched timelines', () => {
    const lattice = createWeatherLattice(BBOX);
    const invalid = completeResponse(lattice);
    invalid[0].hourly.time[5] = 'not-a-time';
    expect(() => parseOpenMeteoResponse(invalid, lattice)).toThrow(/invalid hourly timestamp/);

    const cadence = completeResponse(lattice);
    cadence[0].hourly.time[5] = '2026-07-11T06:00';
    expect(() => parseOpenMeteoResponse(cadence, lattice)).toThrow(/non-hourly forecast cadence/);

    const truncated = completeResponse(lattice);
    truncated[0] = responseLocation(lattice.latitudes[0], lattice.longitudes[0], 2);
    expect(() => parseOpenMeteoResponse(truncated, lattice)).toThrow(/complete 7-day/);

    const timeline = completeResponse(lattice);
    timeline[1].hourly.time = Array.from(
      { length: 168 },
      (_, hour) => new Date(Date.UTC(2026, 6, 12, hour)).toISOString().slice(0, 16),
    );
    expect(() => parseOpenMeteoResponse(timeline, lattice)).toThrow(/mismatched hourly timeline/);
  });

  it('accepts recorded model-grid snapping and duplicates while retaining requested lattice geometry', () => {
    const lattice = createWeatherLattice(BBOX);
    const response = DEFAULT_SNAPPED_COORDINATES.map(([latitude, longitude], location) => {
      const base = responseLocation(latitude, longitude);
      return responseLocation(latitude, longitude, 168, {
        hourly: {
          ...base.hourly,
          wind_speed_10m: base.hourly.wind_speed_10m.map((value) => value + location),
        },
      });
    });

    expect(lattice.latitudes[0]).toBeCloseTo(39.708101329500536, 10);
    expect(response[0].latitude).toBe(39.713154);
    expect(response[2].latitude).toBe(response[3].latitude);
    expect(response[2].longitude).toBe(response[3].longitude);

    const parsed = parseOpenMeteoResponse(response, lattice);
    const field = new OpenMeteoEnvironmentField(parsed);
    field.resolveTick(60);
    const sample: EnvironmentState = {
      windSpeedMps: 0,
      windFromDeg: 0,
      relHumidityPct: 0,
      airTempC: 0,
    };
    field.sampleInto((BBOX.south + BBOX.north) / 2, (BBOX.west + BBOX.east) / 2, sample);

    expect(field.forecast.lattice).toStrictEqual(lattice);
    expect(parsed.windSpeedMps[0]).toBe(4);
    expect(parsed.windSpeedMps[168]).toBe(5);
    expect(Object.values(sample).every(Number.isFinite)).toBe(true);
  });

  it('rejects only non-finite or geographically out-of-range returned coordinates', () => {
    const lattice = createWeatherLattice(BBOX);
    const invalidLatitude = completeResponse(lattice);
    invalidLatitude[0].latitude = Number.NaN;
    expect(() => parseOpenMeteoResponse(invalidLatitude, lattice)).toThrow(/invalid latitude/);

    const invalidLongitude = completeResponse(lattice);
    invalidLongitude[0].longitude = Number.POSITIVE_INFINITY;
    expect(() => parseOpenMeteoResponse(invalidLongitude, lattice)).toThrow(/invalid longitude/);

    const outOfRangeLatitude = completeResponse(lattice);
    outOfRangeLatitude[0].latitude = 90.0001;
    expect(() => parseOpenMeteoResponse(outOfRangeLatitude, lattice)).toThrow(/out-of-range coordinates/);

    const outOfRangeLongitude = completeResponse(lattice);
    outOfRangeLongitude[0].longitude = -180.0001;
    expect(() => parseOpenMeteoResponse(outOfRangeLongitude, lattice)).toThrow(/out-of-range coordinates/);

    const legalExtremes = completeResponse(lattice);
    legalExtremes[0].latitude = -90;
    legalExtremes[0].longitude = 180;
    expect(() => parseOpenMeteoResponse(legalExtremes, lattice)).not.toThrow();
  });

  it('retains strict finite-number and weather-range validation', () => {
    const lattice = createWeatherLattice(BBOX);
    const nonFiniteHourly = completeResponse(lattice);
    nonFiniteHourly[3].hourly.wind_speed_10m[4] = Number.NaN;
    expect(() => parseOpenMeteoResponse(nonFiniteHourly, lattice)).toThrow(/invalid wind_speed_10m\[4\]/);

    const outOfRangeHourly = completeResponse(lattice);
    outOfRangeHourly[3].hourly.relative_humidity_2m[4] = 101;
    expect(() => parseOpenMeteoResponse(outOfRangeHourly, lattice)).toThrow(/out-of-range hourly weather/);

    const nonFiniteCurrent = completeResponse(lattice);
    nonFiniteCurrent[3].current = { ...nonFiniteCurrent[3].current, temperature_2m: Number.POSITIVE_INFINITY };
    expect(() => parseOpenMeteoResponse(nonFiniteCurrent, lattice)).toThrow(/invalid current\.temperature_2m/);

    const outOfRangeCurrent = completeResponse(lattice);
    outOfRangeCurrent[3].current = { ...outOfRangeCurrent[3].current, wind_speed_10m: -1 };
    expect(() => parseOpenMeteoResponse(outOfRangeCurrent, lattice)).toThrow(/out-of-range current weather/);
  });

  it('strictly validates current.time against the shared hourly timeline', () => {
    const lattice = createWeatherLattice(BBOX);
    const malformed = completeResponse(lattice);
    malformed[0].current = { ...malformed[0].current, time: 'garbage' };
    expect(() => parseOpenMeteoResponse(malformed, lattice)).toThrow(/invalid current\.time/);

    const outsideTimeline = completeResponse(lattice);
    outsideTimeline[0].current = { ...outsideTimeline[0].current, time: '2026-07-10T23:45' };
    expect(() => parseOpenMeteoResponse(outsideTimeline, lattice)).toThrow(/outside the hourly timeline/);

    const mismatched = completeResponse(lattice);
    mismatched[1].current = { ...mismatched[1].current, time: '2026-07-11T00:15' };
    expect(() => parseOpenMeteoResponse(mismatched, lattice)).toThrow(/mismatched current\.time/);
  });

  it('validates current units independently of hourly units', () => {
    const lattice = createWeatherLattice(BBOX);
    const wrongCurrentUnits = completeResponse(lattice);
    wrongCurrentUnits[0] = responseLocation(lattice.latitudes[0], lattice.longitudes[0], 168, {
      current_units: { ...wrongCurrentUnits[0].current_units, wind_speed_10m: 'km/h' },
    });
    expect(() => parseOpenMeteoResponse(wrongCurrentUnits, lattice)).toThrow(/current_units.*unit/);

    const wrongHourlyUnits = completeResponse(lattice);
    wrongHourlyUnits[0] = responseLocation(lattice.latitudes[0], lattice.longitudes[0], 168, {
      hourly_units: { ...wrongHourlyUnits[0].hourly_units, relative_humidity_2m: 'fraction' },
    });
    expect(() => parseOpenMeteoResponse(wrongHourlyUnits, lattice)).toThrow(/hourly_units.*unit/);
  });
});

describe('forecast interpolation', () => {
  const lattice = createWeatherLattice(BBOX);
  const center = { lat: (BBOX.south + BBOX.north) / 2, lng: (BBOX.west + BBOX.east) / 2 };

  it('interpolates time linearly and wind direction by the shortest circular arc', () => {
    const field = new OpenMeteoEnvironmentField(syntheticForecast(lattice, 2, (_location, hour) => ({
      windSpeedMps: hour === 0 ? 2 : 10,
      windFromDeg: hour === 0 ? 350 : 10,
      relHumidityPct: hour === 0 ? 20 : 60,
      airTempC: hour === 0 ? 10 : 30,
    })));
    const out = {} as EnvironmentState;
    field.resolveTick(30);
    field.sampleInto(center.lat, center.lng, out);
    expect(out).toMatchObject({ windSpeedMps: 6, relHumidityPct: 40, airTempC: 20 });
    expect(Math.min(out.windFromDeg, 360 - out.windFromDeg)).toBeCloseTo(0);
    expect(circularLerpDegrees(10, 350, 0.5)).toBe(0);
  });

  it('bilinearly interpolates space and clamps coordinates and forecast horizons', () => {
    const field = new OpenMeteoEnvironmentField(syntheticForecast(lattice, 2, (location, hour) => {
      const row = Math.floor(location / lattice.cols);
      const col = location % lattice.cols;
      const base = row * 10 + col * 2;
      return { windSpeedMps: base + hour * 100, windFromDeg: 350 + col * 5, relHumidityPct: base, airTempC: base };
    }));
    const out = {} as EnvironmentState;
    field.resolveTick(-60);
    field.sampleInto(center.lat, center.lng, out);
    expect(out.windSpeedMps).toBeCloseTo(24);
    expect(out.relHumidityPct).toBeCloseTo(24);

    const wrapField = new OpenMeteoEnvironmentField(syntheticForecast(lattice, 2, (location) => ({
      windSpeedMps: 5,
      windFromDeg: location % lattice.cols < 2 ? 350 : 10,
      relHumidityPct: 30,
      airTempC: 20,
    })));
    wrapField.sampleInto(BBOX.south, BBOX.west + (BBOX.east - BBOX.west) * 0.375, out);
    expect(Math.min(out.windFromDeg, 360 - out.windFromDeg)).toBeCloseTo(0);

    field.sampleInto(BBOX.north + 10, BBOX.west - 10, out);
    expect(out.relHumidityPct).toBe(40);

    field.resolveTick(60 * 999);
    field.sampleInto(BBOX.south, BBOX.west, out);
    expect(out.windSpeedMps).toBe(100);
  });
});
