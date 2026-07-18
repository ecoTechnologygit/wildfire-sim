import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import type { Feature } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import { getEngine, useSimStore } from '../state/store';
import { simEvents } from '../state/events';
import { FireRasterLayer } from './fireLayer';
import { EnsembleRasterOverlay, ensureIgnitionMarkerLayer, removeIgnitionMarkerLayer, setIgnitionMarkers } from './ensembleLayer';
import { DETECTION_CANDIDATE_LAYER_ID, ensureDetectionLayers, removeDetectionLayers, setDetectionCandidates, setDetectionUnburnableMarkers } from './detectionsLayer';
import type { BBox } from '../engine/types';

const BASEMAP_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    carto: {
      type: 'raster',
      tiles: ['a', 'b', 'c', 'd'].map(
        (s) => `https://${s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png`,
      ),
      tileSize: 256,
      attribution: '© OpenStreetMap contributors © CARTO',
    },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0b0e11' } },
    {
      id: 'carto',
      type: 'raster',
      source: 'carto',
      paint: { 'raster-opacity': 0.85, 'raster-saturation': -0.3 },
    },
  ],
};

function outlineGeoJSON(bbox: BBox): Feature {
  const { west, south, east, north } = bbox;
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: [
        [west, north],
        [east, north],
        [east, south],
        [west, south],
        [west, north],
      ],
    },
  };
}

export function MapView() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const initialBbox = getEngine().grid.bbox;
    const map = new maplibregl.Map({
      container,
      style: BASEMAP_STYLE,
      bounds: [
        [initialBbox.west, initialBbox.south],
        [initialBbox.east, initialBbox.north],
      ],
      fitBoundsOptions: { padding: 48 },
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');

    const fireLayer = new FireRasterLayer(
      getEngine,
      () => useSimStore.getState().displayMode,
      () => useSimStore.getState().elevationScale,
      () => useSimStore.getState().moistureClass,
      () => useSimStore.getState().fireOutputQuantity,
    );
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__fireLayer = fireLayer;
    }
    const ensembleOverlay = new EnsembleRasterOverlay();

    map.on('load', () => {
      map.addLayer(fireLayer);
      map.addSource('grid-outline', { type: 'geojson', data: outlineGeoJSON(getEngine().grid.bbox) });
      map.addLayer({
        id: 'grid-outline',
        type: 'line',
        source: 'grid-outline',
        paint: {
          'line-color': '#ff5a1f',
          'line-width': 1.2,
          'line-opacity': 0.75,
          'line-dasharray': [3, 2],
        },
      });
      fireLayer.setGrid(getEngine().grid);
      ensembleOverlay.attach(map);
      syncEnsemble();
      syncDetections();
      map.on('click', DETECTION_CANDIDATE_LAYER_ID, (e) => {
        const rowIndex = e.features?.[0]?.properties?.rowIndex;
        if (typeof rowIndex === 'number') useSimStore.getState().toggleDetectionCandidate(rowIndex);
      });
    });

    function syncEnsemble(): void {
      if (!map.isStyleLoaded()) return;
      const state = useSimStore.getState();
      const engine = getEngine();
      if (state.mode === 'ensemble') {
        ensureIgnitionMarkerLayer(map);
        setIgnitionMarkers(map, state.ensembleIgnitionCells.map((cell) => engine.grid.cellCenterLngLat(cell)));
      } else {
        removeIgnitionMarkerLayer(map);
      }
      const horizonTicks = state.ensembleManifest?.scenario.horizonTicks ?? 0;
      ensembleOverlay.render(engine.grid.bbox, engine.grid.rows, engine.grid.cols, state.ensembleAggregate, state.ensembleLayer, state.ensembleArrivalQuantile, horizonTicks);
    }

    function syncDetections(): void {
      if (!map.isStyleLoaded()) return;
      const state = useSimStore.getState();
      const inMode = state.mode === 'detections';
      if (inMode || state.detectionUnburnableMarkers.length > 0) {
        ensureDetectionLayers(map);
        setDetectionCandidates(map, inMode ? state.detectionCandidates : [], new Set(inMode ? state.detectionRejectedRows : []));
        setDetectionUnburnableMarkers(map, state.detectionUnburnableMarkers);
      } else {
        removeDetectionLayers(map);
      }
    }

    map.on('click', (e) => {
      const store = useSimStore.getState();
      if (store.mode === 'ensemble') store.toggleEnsembleIgnitionAtLngLat(e.lngLat.lng, e.lngLat.lat);
      else if (store.mode === 'live') store.igniteAtLngLat(e.lngLat.lng, e.lngLat.lat);
    });
    map.on('mousemove', (e) => {
      const store = useSimStore.getState();
      if (store.displayMode === 'outputs') store.setHoveredFireOutputsAtLngLat(e.lngLat.lng, e.lngLat.lat);
    });
    map.on('mouseout', () => { if (useSimStore.getState().displayMode === 'outputs') useSimStore.getState().clearHoveredFireOutputs(); });
    const syncViewBbox = () => {
      const b = map.getBounds();
      useSimStore.getState().setViewBbox({
        west: b.getWest(),
        south: b.getSouth(),
        east: b.getEast(),
        north: b.getNorth(),
      });
    };
    map.on('moveend', syncViewBbox);

    const offPaint = simEvents.on('paint', () => fireLayer.tickUpdate());
    const offInvalidate = simEvents.on('invalidate', () => { fireLayer.invalidate(); syncEnsemble(); syncDetections(); });
    const offGrid = simEvents.on('grid', () => {
      if (!map.isStyleLoaded()) return;
      fireLayer.setGrid(getEngine().grid);
      const outline = map.getSource('grid-outline') as maplibregl.GeoJSONSource | undefined;
      outline?.setData(outlineGeoJSON(getEngine().grid.bbox));
      syncEnsemble();
      syncDetections();
    });

    return () => {
      offPaint();
      offInvalidate();
      offGrid();
      ensembleOverlay.detach();
      map.remove();
    };
  }, []);

  return <div ref={containerRef} className="map-root" />;
}
