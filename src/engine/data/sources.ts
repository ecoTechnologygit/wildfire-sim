/**
 * Catalog of the publicly available datasets this framework is designed to
 * consume. Each entry names the provider/factor that will consume it once
 * wired. Shown in the UI so operators know what is real data vs. synthetic.
 */
export interface PublicSource {
  key: string;
  name: string;
  url: string;
  provides: string;
  consumer: string;
  status: 'wired' | 'planned';
}

export const PUBLIC_SOURCES: readonly PublicSource[] = [
  {
    key: 'open-meteo',
    name: 'Open-Meteo Forecast API',
    url: 'https://open-meteo.com/',
    provides: 'Wind speed/direction, RH, temperature (no API key)',
    consumer: 'wind speed/direction → Rothermel midflame wind & ember transport; RH/temperature → heuristic risk score only',
    status: 'wired',
  },
  {
    key: 'usgs-3dep',
    name: 'USGS 3DEP Elevation',
    url: 'https://www.usgs.gov/3d-elevation-program',
    provides: 'Best-available multi-resolution Bare Earth DEM · documented meters · strict 100% target coverage',
    consumer: 'mandatory elevation provider → slope factor',
    status: 'wired',
  },
  {
    key: 'landfire',
    name: 'LANDFIRE LF2024 FBFM40',
    url: 'https://landfire.gov/fuel/fbfm40',
    provides: '40 Scott & Burgan fire behavior fuel models (ImageServer GeoTIFF); FBFM40→Albini selection is an approximation, not a direct cited crosswalk',
    consumer: 'fuel provider → fuel factor (synthetic fallback offline); research-only spotting approximation, not an operational prediction',
    status: 'wired',
  },
  {
    key: 'landfire-evt',
    name: 'LANDFIRE LF2024 Existing Vegetation Type',
    url: 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer',
    provides: '30 m thematic EVT ecological groups; mandatory Douglas-fir GROUP-LEVEL ELIGIBILITY companion to FBFM40; FBFM40→Albini selection is an approximation, not a direct cited crosswalk',
    consumer: 'research-only spherical-proxy ember spotting eligibility; FBFM40→Albini approximation is not an operational spotting prediction',
    status: 'wired',
  },
  {
    key: 'nasa-firms',
    name: 'NASA FIRMS Active Fire',
    url: 'https://firms.modaps.eosdis.nasa.gov/',
    provides: 'Satellite fire detections (VIIRS active-fire CSV, keyless static per-region download — no API key; file-import only, not CORS-enabled for live fetch)',
    consumer: 'ignition seeding from operator-reviewed detections (Detections mode)',
    status: 'wired',
  },
  {
    key: 'nws',
    name: 'NOAA / NWS API',
    url: 'https://www.weather.gov/documentation/services-web-api',
    provides: 'Fire weather watches, red flag warnings, gridded forecasts',
    consumer: 'risk index calibration & alerting',
    status: 'planned',
  },
];
