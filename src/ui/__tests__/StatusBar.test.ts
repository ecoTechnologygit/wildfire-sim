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
    moistureData: { mode: 'ready', detail: 'retained composite', replay: true, snapshotId: 'm1-abc', coveragePct: 100, nbmAgeMs: 3_600_000, gridMetAgeMs: 86_400_000 },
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
  it('discloses moisture coverage, class ages, replay mode, and local identity', () => {
    view.state.engineStatus = 'ready';
    const markup = renderToStaticMarkup(createElement(StatusBar));
    expect(markup).toContain('DEAD-FUEL MOISTURE · READY');
    expect(markup).toContain('REPLAY · 100.0% COVERAGE · 1H/10H AGE 1.0H · 100H AGE 24.0H');
    expect(markup).toContain('SNAPSHOT m1-abc');
  });
});
