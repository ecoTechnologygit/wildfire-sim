import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    stats: { tick: 0, simMinutes: 0, burningCount: 0, burnedCount: 0, ignitedThisTick: 0, footprintHa: 0 },
    risk: { score: 51, band: 'HIGH' },
    running: false,
    weatherSampleLabel: 'GRID CENTER',
    engineStatus: 'ready' as 'loading' | 'ready' | 'error',
    engineDetail: 'All configured providers settled',
    elevationData: { mode: 'ready' as 'loading' | 'ready' | 'error', detail: '100% coverage' },
    retryElevation: vi.fn(),
    moistureData: { mode: 'ready' as 'loading' | 'ready' | 'error' | 'replay-unavailable', detail: 'retained composite', replay: true, snapshotId: 'm3-verified-abc', livePolicy: 'verified' as 'verified' | 'degraded', gridMetFreshnessLimitMs: 172_800_000 as number | undefined, coveragePct: 100 as number | undefined, nbmValidHourMs: Date.UTC(2026, 5, 1, 12) as number | undefined, gridMetValidDayMs: Date.UTC(2026, 5, 1) as number | undefined, nbmAgeMs: 3_600_000 as number | undefined, gridMetAgeMs: 86_400_000 as number | undefined },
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
});
