import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    mode: 'live' as 'live' | 'ensemble' | 'detections',
    enterEnsembleMode: vi.fn(),
    exitEnsembleMode: vi.fn(),
    enterDetectionsMode: vi.fn(),
    exitDetectionsMode: vi.fn(),
    stats: { tick: 0, simMinutes: 0, burningCount: 0, burnedCount: 0, ignitedThisTick: 0, footprintHa: 0 },
    risk: { score: 51, band: 'HIGH' },
    running: false,
    weatherSampleLabel: 'GRID CENTER',
    engineStatus: 'ready' as 'loading' | 'ready' | 'error',
    engineDetail: 'All configured providers settled',
    elevationData: { mode: 'ready' as 'loading' | 'ready' | 'error', detail: '100% coverage' },
    retryElevation: vi.fn(),
    moistureData: { mode: 'ready' as 'loading' | 'ready' | 'error' | 'replay-unavailable', detail: 'retained composite', replay: true, snapshotId: 'm3-verified-abc', livePolicy: 'verified' as 'verified' | 'degraded', gridMetFreshnessLimitMs: 172_800_000 as number | undefined, coveragePct: 100 as number | undefined, nbmValidHourMs: Date.UTC(2026, 5, 1, 12) as number | undefined, gridMetValidDayMs: Date.UTC(2026, 5, 1) as number | undefined, nbmAgeMs: 3_600_000 as number | undefined, gridMetAgeMs: 86_400_000 as number | undefined },
    spottingEnabled: true,
    spottingData: { mode: 'ready' as const, detail: 'LF2024 EVT ready' },
    spottingAlbiniApproximationDisclosure: 'FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION' as const,
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { StatusBar } from '../StatusBar';

describe('StatusBar weather provenance', () => {
  it.each([
    ['ACTIVE-FRONT MAX', 82, 'EXTREME'],
    ['GRID CENTER', 18, 'LOW'],
  ] as const)('renders %s beside the convergence-risk readout', (weatherSampleLabel, score, band) => {
    view.state.weatherSampleLabel = weatherSampleLabel;
    view.state.risk = { score, band };

    const markup = renderToStaticMarkup(createElement(StatusBar));

    expect(markup).toContain(`CONVERGENCE RISK · ${weatherSampleLabel}`);
    expect(markup).toContain(`${score} · ${band}`);
  });

  it('surfaces a concrete failed 3DEP state with retry', () => {
    view.state.engineStatus = 'error';
    view.state.engineDetail = 'Mandatory USGS 3DEP elevation failed: no coverage';
    view.state.elevationData = { mode: 'error', detail: 'no coverage' };
    const markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toContain('MODEL INPUTS · ERROR');
    expect(markup).toContain('3DEP ERROR');
    expect(markup).toContain('RETRY 3DEP');
    expect(markup).toContain('Mandatory USGS 3DEP elevation failed: no coverage');
  });
  it('preserves and discloses both source times/ages, coverage, replay exemption, identity, and composite state', () => {
    view.state.engineStatus = 'ready';
    let markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toContain('DEAD-FUEL MOISTURE · READY');
    expect(markup).toContain('REPLAY · CURRENT-AGE EXEMPT · ORIGINAL VERIFIED LIVE POLICY · 100.0% COVERAGE');
    expect(markup).toContain('NBM VALID 2026-06-01T12:00:00.000Z · NBM AGE 1.0H');
    expect(markup).toContain('GRIDMET VALID 2026-06-01T00:00:00.000Z · GRIDMET AGE 24.0H');
    expect(markup).toContain('SNAPSHOT m3-verified-abc');
    view.state.moistureData.replay = false; view.state.moistureData.mode = 'error'; view.state.moistureData.detail = 'gridMET stale'; view.state.moistureData.livePolicy = 'degraded'; view.state.moistureData.gridMetFreshnessLimitMs = 259_200_000;
    markup = renderToStaticMarkup(createElement(StatusBar)); expect(markup).toContain('DEGRADED LIVE · GRIDMET ≤72H · NOT FOR OPERATIONAL DECISIONS'); expect(markup).toContain('NBM VALID 2026-06-01T12:00:00.000Z');
    view.state.moistureData.mode = 'loading'; view.state.moistureData.nbmValidHourMs = undefined; view.state.moistureData.gridMetValidDayMs = undefined; view.state.moistureData.nbmAgeMs = undefined; view.state.moistureData.gridMetAgeMs = undefined; view.state.moistureData.coveragePct = undefined;
    markup = renderToStaticMarkup(createElement(StatusBar)); expect(markup).toContain('DEGRADED LIVE · GRIDMET ≤72H · NOT FOR OPERATIONAL DECISIONS · COVERAGE — · NBM VALID — · NBM AGE — · GRIDMET VALID — · GRIDMET AGE —');
    view.state.moistureData.mode = 'replay-unavailable'; view.state.moistureData.replay = true; markup = renderToStaticMarkup(createElement(StatusBar)); expect(markup).toContain('DEAD-FUEL MOISTURE · REPLAY-UNAVAILABLE'); expect(markup).toContain('REPLAY · CURRENT-AGE EXEMPT · ORIGINAL DEGRADED LIVE POLICY');
  });
  it('discloses the non-operational FBFM40-to-Albini approximation beside the retained EVT and transport qualifiers', () => {
    const markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toContain('GROUP-LEVEL ELIGIBILITY');
    expect(markup).toContain('RESEARCH-ONLY · SPHERICAL-PROXY');
    expect(markup).toContain('FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION');
  });
  it('shows CBH provider state, mixed vintages, and initiation-only scope independently of surface readiness', () => {
    Object.assign(view.state as unknown as Record<string, unknown>, {
      crownData: { mode: 'unavailable', detail: 'LF2022 CBH nodata on burnable cell', coveredBurnableCells: 0 },
    });
    const markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toContain('CROWN INITIATION · UNAVAILABLE');
    expect(markup).toContain('MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION');
    expect(markup).toContain('INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL');
  });
});

describe('StatusBar mode toggle', () => {
  it('shows LIVE active and ENSEMBLE enabled/inert when the published generation is ready', () => {
    view.state.mode = 'live';
    view.state.engineStatus = 'ready';
    const markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toMatch(/mode-toggle-btn is-active"[^>]*>\s*LIVE/);
    expect(markup).not.toMatch(/ENSEMBLE<\/button>[^]*disabled=""/);
  });

  it('disables ENSEMBLE entry while the engine is not ready, and marks ENSEMBLE active once entered', () => {
    view.state.mode = 'live';
    view.state.engineStatus = 'loading';
    let markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toContain('Ensemble mode requires a complete published generation');

    view.state.mode = 'ensemble';
    view.state.engineStatus = 'ready';
    markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toMatch(/mode-toggle-btn is-active"[^>]*>\s*ENSEMBLE/);
  });

  it('disables DETECTIONS entry while the engine is not ready, and marks DETECTIONS active once entered', () => {
    view.state.mode = 'live';
    view.state.engineStatus = 'loading';
    let markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toContain('Detections mode requires a complete published generation');

    view.state.mode = 'detections';
    view.state.engineStatus = 'ready';
    markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toMatch(/mode-toggle-btn is-active"[^>]*>\s*DETECTIONS/);
    expect(markup).toMatch(/mode-toggle-btn"[^>]*>\s*LIVE/);
  });
});
