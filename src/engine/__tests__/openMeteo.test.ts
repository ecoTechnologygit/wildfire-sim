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

const BBOX: BBox = { south: 39.7, north: 39.808, west: -121.68, east: -121.54 };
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
  return { lattice, hours, windSpeedMps, windFromDeg, relHumidityPct, airTempC };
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
    const successfulFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    }) as Response);
    await fetchOpenMeteoField(BBOX, { fetchImpl: successfulFetch as typeof fetch, timeoutMs: 100 });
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

  it('rejects duplicate, wrong, and reordered lattice locations within API rounding tolerance', () => {
    const lattice = createWeatherLattice(BBOX);
    const duplicate = completeResponse(lattice);
    duplicate[1] = duplicate[0];
    expect(() => parseOpenMeteoResponse(duplicate, lattice)).toThrow(/requested lattice slot/);

    const wrong = completeResponse(lattice);
    wrong[7] = responseLocation(lattice.latitudes[7] + 0.01, lattice.longitudes[7]);
    expect(() => parseOpenMeteoResponse(wrong, lattice)).toThrow(/requested lattice slot/);

    const reordered = completeResponse(lattice);
    [reordered[5], reordered[6]] = [reordered[6], reordered[5]];
    expect(() => parseOpenMeteoResponse(reordered, lattice)).toThrow(/requested lattice slot/);
  });

  it('rejects duplicate, reordered, and ambiguous coordinates in a sub-tolerance lattice', () => {
    const lattice = createWeatherLattice({
      south: 39.7,
      north: 39.7006,
      west: -121.68,
      east: -121.6794,
    });
    expect(lattice.rows).toBe(3);
    expect(lattice.cols).toBe(3);
    expect(lattice.longitudes[1] - lattice.longitudes[0]).toBeLessThanOrEqual(0.001);
    expect(() => parseOpenMeteoResponse(completeResponse(lattice), lattice)).not.toThrow();

    const duplicate = completeResponse(lattice);
    duplicate[1] = duplicate[0];
    expect(() => parseOpenMeteoResponse(duplicate, lattice)).toThrow(/requested lattice slot/);

    const reordered = completeResponse(lattice);
    [reordered[0], reordered[1]] = [reordered[1], reordered[0]];
    expect(() => parseOpenMeteoResponse(reordered, lattice)).toThrow(/requested lattice slot/);

    const ambiguous = completeResponse(lattice);
    ambiguous[1] = responseLocation(
      lattice.latitudes[1],
      (lattice.longitudes[0] + lattice.longitudes[1]) / 2,
    );
    expect(() => parseOpenMeteoResponse(ambiguous, lattice)).toThrow(/ambiguously matches/);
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
