import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
const actions = vi.hoisted(() => ({ refresh: vi.fn(), replay: vi.fn(), remove: vi.fn(), setPolicy: vi.fn() }));
const view = vi.hoisted(() => ({
  state: {
    gridInfo: { rows: 2, cols: 3, cellSizeM: 30, seed: 1 },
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
});
