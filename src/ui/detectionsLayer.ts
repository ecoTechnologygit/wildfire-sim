import maplibregl from 'maplibre-gl';
import { footprintEllipseRing, type DetectionCandidate, type DetectionUnburnableMarker } from '../engine/data/firmsDetections';

const FOOTPRINT_SOURCE_ID = 'detection-footprints';
const FOOTPRINT_LAYER_ID = 'detection-footprints';
const CANDIDATE_SOURCE_ID = 'detection-candidates';
const CANDIDATE_LAYER_ID = 'detection-candidates';
const UNBURNABLE_SOURCE_ID = 'detection-unburnable';
const UNBURNABLE_LAYER_ID = 'detection-unburnable';

/** The layer id a caller registers a `map.on('click', DETECTION_CANDIDATE_LAYER_ID, ...)` handler against, to toggle accept/reject on the map. */
export const DETECTION_CANDIDATE_LAYER_ID = CANDIDATE_LAYER_ID;

/** VIIRS scan×track footprint ellipses — DISPLAY-ONLY, never consulted for ignition (T13 decided). */
function footprintGeoJSON(candidates: readonly DetectionCandidate[], rejectedRowIndexes: ReadonlySet<number>): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: candidates.map((c) => ({
      type: 'Feature',
      properties: { rowIndex: c.rowIndex, rejected: rejectedRowIndexes.has(c.rowIndex) },
      geometry: { type: 'Polygon', coordinates: [footprintEllipseRing(c.lat, c.lng, c.scanKm, c.trackKm)] },
    })),
  };
}

function candidateGeoJSON(candidates: readonly DetectionCandidate[], rejectedRowIndexes: ReadonlySet<number>): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: candidates.map((c) => ({
      type: 'Feature',
      properties: { rowIndex: c.rowIndex, rejected: rejectedRowIndexes.has(c.rowIndex), confidence: c.confidence },
      geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
    })),
  };
}

function unburnableGeoJSON(markers: readonly DetectionUnburnableMarker[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: markers.map((m) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [m.lng, m.lat] } })),
  };
}

export function ensureDetectionLayers(map: maplibregl.Map): void {
  if (!map.getSource(FOOTPRINT_SOURCE_ID)) map.addSource(FOOTPRINT_SOURCE_ID, { type: 'geojson', data: footprintGeoJSON([], new Set()) });
  if (!map.getLayer(FOOTPRINT_LAYER_ID)) {
    map.addLayer({
      id: FOOTPRINT_LAYER_ID, type: 'fill', source: FOOTPRINT_SOURCE_ID,
      paint: { 'fill-color': ['case', ['get', 'rejected'], '#4a5058', '#ffb000'], 'fill-opacity': 0.16 },
    });
  }
  if (!map.getSource(CANDIDATE_SOURCE_ID)) map.addSource(CANDIDATE_SOURCE_ID, { type: 'geojson', data: candidateGeoJSON([], new Set()) });
  if (!map.getLayer(CANDIDATE_LAYER_ID)) {
    map.addLayer({
      id: CANDIDATE_LAYER_ID, type: 'circle', source: CANDIDATE_SOURCE_ID,
      paint: {
        'circle-radius': 5,
        'circle-color': ['case', ['get', 'rejected'], '#4a5058', ['match', ['get', 'confidence'], 'high', '#ff3b1f', 'nominal', '#ff9a1f', '#ffd23f']],
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#0b0d10',
      },
    });
  }
  if (!map.getSource(UNBURNABLE_SOURCE_ID)) map.addSource(UNBURNABLE_SOURCE_ID, { type: 'geojson', data: unburnableGeoJSON([]) });
  if (!map.getLayer(UNBURNABLE_LAYER_ID)) {
    map.addLayer({
      id: UNBURNABLE_LAYER_ID, type: 'circle', source: UNBURNABLE_SOURCE_ID,
      paint: { 'circle-radius': 7, 'circle-color': '#2b2f36', 'circle-stroke-width': 2, 'circle-stroke-color': '#8892a0' },
    });
  }
}

export function removeDetectionLayers(map: maplibregl.Map): void {
  for (const [layer, source] of [
    [FOOTPRINT_LAYER_ID, FOOTPRINT_SOURCE_ID],
    [CANDIDATE_LAYER_ID, CANDIDATE_SOURCE_ID],
    [UNBURNABLE_LAYER_ID, UNBURNABLE_SOURCE_ID],
  ] as const) {
    if (map.getLayer(layer)) map.removeLayer(layer);
    if (map.getSource(source)) map.removeSource(source);
  }
}

export function setDetectionCandidates(map: maplibregl.Map, candidates: readonly DetectionCandidate[], rejectedRowIndexes: ReadonlySet<number>): void {
  (map.getSource(CANDIDATE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(candidateGeoJSON(candidates, rejectedRowIndexes));
  (map.getSource(FOOTPRINT_SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(footprintGeoJSON(candidates, rejectedRowIndexes));
}

export function setDetectionUnburnableMarkers(map: maplibregl.Map, markers: readonly DetectionUnburnableMarker[]): void {
  (map.getSource(UNBURNABLE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(unburnableGeoJSON(markers));
}
