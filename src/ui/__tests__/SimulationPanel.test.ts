import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
const actions = vi.hoisted(() => ({ refresh: vi.fn(), replay: vi.fn(), remove: vi.fn(), setPolicy: vi.fn(), retryLive: vi.fn(), retryOffline: vi.fn(), cancel: vi.fn(), exportBundle: vi.fn(async () => null), importBundle: vi.fn(async () => undefined) }));
const view = vi.hoisted(() => ({
  state: {
    mode: 'live' as 'live' | 'ensemble' | 'detections',
    detectionCandidates: [] as unknown[],
    gridInfo: { rows: 2, cols: 3, cellSizeM: 30, seed: 1 },
    engineStatus: 'ready' as 'loading' | 'ready' | 'error' | 'superseded',
    inputProfile: 'live' as 'live' | 'offline-fallback' | 'imported-replay',
    spreadScale: 1,
    fuelData: { mode: 'live', detail: 'LANDFIRE ready' },
    elevationData: { mode: 'ready', detail: '3DEP ready' },
    moistureData: { mode: 'ready', detail: 'REPLAY retained inputs', replay: true, gridMetValidDayMs: undefined as number | undefined, gridMetAgeMs: undefined as number | undefined },
    moistureLivePolicy: 'verified' as 'verified' | 'degraded',
    moistureSnapshots: [{ id: 'm3-verified-local-snapshot', livePolicy: 'verified' as const, requestedTimeMs: Date.UTC(2026, 5, 1, 12), geometry: { bbox: { west: -121.25, east: -120.75, south: 38.75, north: 39.25 } } }],
    setSpreadScale: vi.fn(),
    rerollSeed: vi.fn(),
    captureViewArea: vi.fn(),
    refreshMoistureSnapshots: actions.refresh,
    replayMoistureSnapshot: actions.replay,
    deleteMoistureSnapshot: actions.remove,
    setMoistureLivePolicy: actions.setPolicy,
  },
}));
vi.mock('../../state/store', () => ({ useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state) }));
import { SimulationPanel } from '../panels/SimulationPanel';
function visit(node: ReactNode, callback: (label: string, click: (() => void) | undefined) => void): void { if (Array.isArray(node)) { node.forEach((child) => visit(child, callback)); return; } if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return; const children = node.props.children; const label = typeof children === 'string' ? children : ''; callback(label, node.props.onClick); visit(children, callback); }
describe('moisture-input replay, degraded-live, and spotting controls', () => {
  it('lists local valid time, bbox, identity and behaviorally invokes refresh/replay/delete', () => {
    actions.refresh.mockReset(); actions.replay.mockReset(); actions.remove.mockReset();
    const markup = renderToStaticMarkup(createElement(SimulationPanel));
    expect(markup).toContain('MOISTURE-INPUT REPLAY');
    expect(markup).toContain('2026-06-01T12:00:00.000Z');
    expect(markup).toContain('-121.25,38.75–-120.75,39.25');
    expect(markup).toContain('m3-verified-local-snapshot');
    expect(markup).toContain('retained source bytes only');
    const tree = SimulationPanel();
    visit(tree, (label, click) => { if (['REFRESH LOCAL', 'REPLAY', 'DELETE'].includes(label)) click?.(); });
    expect(actions.refresh).toHaveBeenCalledOnce();
    expect(actions.replay).toHaveBeenCalledWith('m3-verified-local-snapshot');
    expect(actions.remove).toHaveBeenCalledWith('m3-verified-local-snapshot');
  });

  it('requires an explicit degraded-live selection and discloses its 72-hour, non-operational policy', () => {
    actions.setPolicy.mockReset();
    view.state.moistureData = { mode: 'error', detail: 'gridMET stale', replay: false, gridMetValidDayMs: Date.UTC(2026, 5, 1), gridMetAgeMs: 52 * 3_600_000 };
    view.state.moistureLivePolicy = 'verified';
    const markup = renderToStaticMarkup(createElement(SimulationPanel));
    expect(markup).toContain('100H LIVE POLICY');
    expect(markup).toContain('VERIFIED ≤48H');
    expect(markup).toContain('DEGRADED ≤72H');
    expect(markup).not.toMatch(/<button[^>]*disabled=""[^>]*>DEGRADED ≤72H<\/button>/);
    expect(markup).toContain('SELECT DEGRADED ≤72H TO RETRY AND UNBLOCK THE SIMULATION');
    const tree = SimulationPanel();
    visit(tree, (label, click) => { if (label === 'DEGRADED ≤72H') click?.(); });
    expect(actions.setPolicy).toHaveBeenCalledWith('degraded');
    view.state.moistureLivePolicy = 'degraded';
    const degradedMarkup = renderToStaticMarkup(createElement(SimulationPanel));
    expect(degradedMarkup).toContain('NOT FOR OPERATIONAL DECISIONS');
    expect(degradedMarkup).toContain('GRIDMET 2026-06-01T00:00:00.000Z · 52.0H old.');
  });

  it('discloses ready EVT coverage, the spherical proxy, and typed source-class provenance in event inspection', () => {
    Object.assign(view.state as unknown as Record<string, unknown>, {
      spottingEnabled: true,
      spottingData: { mode: 'ready', detail: 'LF2024 EVT · 30 m native', eligibleCells: 3, uncalibratedCells: 2 },
      spottingTransportDisclosure: 'RESEARCH-ONLY · SPHERICAL-PROXY',
      spottingAlbiniApproximationDisclosure: 'FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION',
      emberEvents: [{ tick: 4, sourceCell: 7, landingCell: 12, evtCode: 7035, provenance: 'GROUP-LEVEL ELIGIBILITY', distanceM: 120, reason: 'ignited', transport: 'RESEARCH-ONLY · SPHERICAL-PROXY', albiniModel: 'medium-conifer-slash', albiniMapping: 'FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION' }],
    });
    const markup = renderToStaticMarkup(createElement(SimulationPanel));
    expect(markup).toContain('GROUP-LEVEL ELIGIBILITY');
    expect(markup).toContain('EVT 7035');
    expect(markup).toContain('RESEARCH-ONLY · SPHERICAL-PROXY');
    expect(markup).toContain('FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION');
    expect(markup).toContain('medium-conifer-slash');
  });

  it('renders structured profile identities and every captured valid time, with recovery actions', () => {
    actions.retryLive.mockReset(); actions.retryOffline.mockReset(); actions.cancel.mockReset();
    Object.assign(view.state as unknown as Record<string, unknown>, {
      engineStatus: 'error',
      engineDetail: 'EVT unavailable',
      completeProfiles: [{
        id: 'cp1-1700000000000-0123456789abcdef',
        capturedAtMs: Date.UTC(2026, 6, 15),
        inputs: {
          elevation: { id: 'usgs-3dep-bare-earth', mode: 'live', validTimesMs: [] },
          fuel: { id: 'landfire-lf2024-fbfm40', mode: 'live', validTimesMs: [] },
          moisture: { id: 'gridmet-nbm-nelson', mode: 'live', validTimesMs: [Date.UTC(2026, 6, 14), Date.UTC(2026, 6, 15)] },
          evt: { id: 'landfire-lf2024-evt', mode: 'live', validTimesMs: [] },
          weather: { id: 'open-meteo-forecast', mode: 'live', validTimesMs: [Date.UTC(2026, 6, 15, 1)] },
        },
      }],
      retryLive: actions.retryLive,
      retryOfflineFallback: actions.retryOffline,
      cancelReplacement: actions.cancel,
    });
    const markup = renderToStaticMarkup(createElement(SimulationPanel));
    expect(markup).toContain('open-meteo-forecast (live)');
    expect(markup).toContain('2026-07-14T00:00:00.000Z');
    expect(markup).toContain('2026-07-15T00:00:00.000Z');
    expect(markup).toContain('2026-07-15T01:00:00.000Z');
    const tree = SimulationPanel();
    visit(tree, (label, click) => { if (['RETRY LIVE', 'RETRY OFFLINE', 'CANCEL'].includes(label)) click?.(); });
    expect(actions.retryLive).toHaveBeenCalledOnce();
    expect(actions.retryOffline).toHaveBeenCalledWith('cp1-1700000000000-0123456789abcdef');
    expect(actions.cancel).toHaveBeenCalledOnce();
  });

  it('prominently discloses historical replay and exposes concise plus detailed portable provenance', () => {
    actions.exportBundle.mockClear();
    Object.assign(view.state as unknown as Record<string, unknown>, {
      engineStatus: 'ready',
      engineDetail: 'REPLAY — NOT CURRENT CONDITIONS · captured source times preserved',
      inputProfile: 'imported-replay',
      archiveStatus: 'imported',
      archiveDetail: 'Imported verified historical replay rm1-0123456789abcdef01234567.',
      exportRunBundle: actions.exportBundle,
      importRunBundle: actions.importBundle,
      runManifest: {
        schemaVersion: 1,
        id: 'rm1-0123456789abcdef01234567',
        generationId: 7,
        createdMs: Date.UTC(2001, 0, 2),
        capturedAtMs: Date.UTC(2001, 0, 2),
        inputProfile: 'live',
        selectedProfileId: null,
        sourcePolicy: 'live-only:verified',
        fallbackDecision: 'none',
        engine: { name: 'emberline', version: '0.1.0', modelVersion: 'rothermel-v1' },
        configuration: { rows: 2, cols: 3, cellSizeM: 30, crs: 'EPSG:4326' },
        inputs: {
          elevation: { id: 'usgs-3dep-bare-earth', mode: 'live', validTimesMs: [] },
          fuel: { id: 'landfire-lf2024-fbfm40', mode: 'live', validTimesMs: [] },
          moisture: { id: 'gridmet-nbm-nelson', mode: 'live', validTimesMs: [Date.UTC(2001, 0, 1)] },
          evt: { id: 'landfire-lf2024-evt', mode: 'live', validTimesMs: [] },
          weather: { id: 'manual-environment', mode: 'manual', validTimesMs: [] },
        },
        providers: {
          moisture: {
            role: 'moisture',
            providerId: 'gridmet-nbm-nelson',
            providerVersion: 'gridmet-nbm-v1',
            source: { mode: 'live', urls: ['https://example.test/moisture'] },
            retrievedAtMs: Date.UTC(2001, 0, 1, 1),
            validTimesMs: [Date.UTC(2001, 0, 1)],
            coverage: { coveredCells: 6, totalCells: 6, percent: 100 },
            resolution: { x: 30, y: 30, unit: 'm' },
            nodata: { count: 0 },
          },
        },
        bundleArtifacts: [{
          role: 'raw',
          path: 'raw/moisture/01-source.bin',
          contentType: 'application/x-netcdf',
          byteLength: 4096,
          sha256: 'a'.repeat(64),
          sourceRelationship: { providerId: 'gridmet-nbm-nelson', sourceRole: 'moisture' },
        }],
      },
    });
    const markup = renderToStaticMarkup(createElement(SimulationPanel));
    expect(markup).toContain('REPLAY — NOT CURRENT CONDITIONS');
    expect(markup).toContain('2001-01-02T00:00:00.000Z');
    expect(markup).toContain('2001-01-01T00:00:00.000Z');
    expect(markup).toMatch(/AGE [0-9]+\.[0-9]H/);
    expect(markup).toContain('IMPORTED-REPLAY · SOURCE LIVE');
    expect(markup).toContain('CURRENT PROVENANCE');
    expect(markup).toContain('href="https://github.com/ecoTechnologygit/wildfire-sim/blob/main/docs/MODEL_CARD.md"');
    expect(markup).toContain('MODEL CARD');
    expect(markup).toContain('INSPECT RUN MANIFEST');
    expect(markup).toContain('COVERAGE 6/6 (100%)');
    expect(markup).toContain('raw/moisture/01-source.bin');
    expect(markup).toContain(`SHA-256 ${'a'.repeat(64)}`);
    expect(markup).toContain('IMPORT ZIP');
    const tree = SimulationPanel();
    visit(tree, (label, click) => { if (label === 'EXPORT ZIP') click?.(); });
    expect(actions.exportBundle).toHaveBeenCalledOnce();
  });

  it('shows a Detections-mode read-only note with a pending candidate count, distinct from Ensemble', () => {
    view.state.mode = 'detections';
    view.state.detectionCandidates = [{}, {}];
    const markup = renderToStaticMarkup(createElement(SimulationPanel));
    expect(markup).toContain('DETECTIONS MODE ACTIVE');
    expect(markup).toContain('this panel is read-only context');
    expect(markup).toContain('2 candidate detections pending review');
    expect(markup).toContain('rerolling the seed or capturing a new view area invalidates the candidate set');
    expect(markup).not.toContain('ENSEMBLE MODE ACTIVE');
    view.state.mode = 'live';
    view.state.detectionCandidates = [];
  });
});
