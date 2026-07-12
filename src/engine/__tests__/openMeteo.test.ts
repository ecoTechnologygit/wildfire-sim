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

function responseLocation(hours = 2, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    latitude: 39.7,
    longitude: -121.6,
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
      time: Array.from({ length: hours }, (_, hour) => `2026-07-11T${String(hour).padStart(2, '0')}:00`),
      temperature_2m: Array.from({ length: hours }, (_, hour) => 20 + hour * 10),
      relative_humidity_2m: Array.from({ length: hours }, (_, hour) => 40 + hour * 20),
      wind_speed_10m: Array.from({ length: hours }, (_, hour) => 4 + hour * 4),
      wind_direction_10m: Array.from({ length: hours }, (_, hour) => hour === 0 ? 350 : 10),
    },
    ...overrides,
  };
}

function completeResponse(lattice: WeatherLattice): Record<string, unknown>[] {
  return Array.from({ length: lattice.rows * lattice.cols }, () => responseLocation());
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
    expect(parsed.hours).toBe(2);
    expect(Array.from(parsed.windSpeedMps.slice(0, 2))).toEqual([4, 8]);
    expect(Array.from(parsed.windFromDeg.slice(0, 2))).toEqual([350, 10]);
    expect(Array.from(parsed.relHumidityPct.slice(0, 2))).toEqual([40, 60]);
    expect(Array.from(parsed.airTempC.slice(0, 2))).toEqual([20, 30]);
  });

  it('rejects partial multi-location, malformed series, mismatched timelines, and wrong units', () => {
    const lattice = createWeatherLattice(BBOX);
    expect(() => parseOpenMeteoResponse(completeResponse(lattice).slice(1), lattice)).toThrow(/24 of 25/);

    const malformed = completeResponse(lattice);
    malformed[4] = responseLocation(2, { hourly: { time: ['a', 'b'], temperature_2m: [20] } });
    expect(() => parseOpenMeteoResponse(malformed, lattice)).toThrow(/hourly/);

    const timeline = completeResponse(lattice);
    timeline[1] = responseLocation(2, {
      hourly: { ...(responseLocation().hourly as object), time: ['2026-07-12T00:00', '2026-07-12T01:00'] },
    });
    expect(() => parseOpenMeteoResponse(timeline, lattice)).toThrow(/mismatched hourly timeline/);

    const wrongUnits = completeResponse(lattice);
    wrongUnits[0] = responseLocation(2, {
      hourly_units: { ...(responseLocation().hourly_units as object), wind_speed_10m: 'km/h' },
    });
    expect(() => parseOpenMeteoResponse(wrongUnits, lattice)).toThrow(/unit/);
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

    field.sampleInto(BBOX.north + 10, BBOX.west - 10, out);
    expect(out.relHumidityPct).toBe(40);

    field.resolveTick(60 * 999);
    field.sampleInto(BBOX.south, BBOX.west, out);
    expect(out.windSpeedMps).toBe(100);
  });
});
