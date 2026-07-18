import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    ensembleIgnitionCells: [] as number[],
    ensembleHorizonMinutes: 360,
    ensembleHorizonPresets: [
      { minutes: 60, available: true, reason: null as string | null },
      { minutes: 180, available: true, reason: null as string | null },
      { minutes: 360, available: true, reason: null as string | null },
      { minutes: 720, available: false, reason: "Beyond the published generation's solved terrain-wind coverage (6.0h)" },
      { minutes: 1_440, available: false, reason: "Beyond the published generation's solved terrain-wind coverage (6.0h)" },
    ],
    ensembleMemberCount: 64,
    ensembleStatus: 'idle' as 'idle' | 'running' | 'complete' | 'error',
    ensembleProgress: null as { completed: number; total: number } | null,
    ensembleError: null as string | null,
    ensembleLayer: 'probability' as 'probability' | 'arrival',
    ensembleArrivalQuantile: 'p50' as 'p10' | 'p50' | 'p90',
    setEnsembleHorizonMinutes: vi.fn(),
    setEnsembleMemberCount: vi.fn(),
    setEnsembleLayer: vi.fn(),
    setEnsembleArrivalQuantile: vi.fn(),
    runEnsemble: vi.fn(),
    cancelEnsemble: vi.fn(),
    exitEnsembleMode: vi.fn(),
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { EnsembleBar } from '../EnsembleBar';

describe('EnsembleBar setup and run chrome', () => {
  it('disables a horizon preset beyond weather coverage with a concrete reason, and requires an ignition marker to run', () => {
    view.state.ensembleIgnitionCells = [];
    view.state.ensembleStatus = 'idle';
    const markup = renderToStaticMarkup(createElement(EnsembleBar));
    expect(markup).toContain('12H');
    expect(markup).toContain('Beyond the published generation');
    expect(markup).toContain('solved terrain-wind coverage');
    expect(markup).toMatch(/RUN<\/button>/);
    expect(markup).toMatch(/disabled=""[^>]*>\s*RUN/);
  });

  it('shows a k/N member progress counter and Cancel while running, never a Run button', () => {
    view.state.ensembleIgnitionCells = [12];
    view.state.ensembleStatus = 'running';
    view.state.ensembleProgress = { completed: 5, total: 64 };
    const markup = renderToStaticMarkup(createElement(EnsembleBar));
    expect(markup).toContain('5/64 MEMBERS');
    expect(markup).toContain('CANCEL');
    expect(markup).not.toContain('>RUN<');
  });

  it('offers the probability/arrival layer switch only once a run is complete', () => {
    view.state.ensembleStatus = 'idle';
    let markup = renderToStaticMarkup(createElement(EnsembleBar));
    expect(markup).not.toContain('P(IGNITED)');

    view.state.ensembleStatus = 'complete';
    view.state.ensembleLayer = 'arrival';
    markup = renderToStaticMarkup(createElement(EnsembleBar));
    expect(markup).toContain('P(IGNITED)');
    expect(markup).toContain('ARRIVAL');
    expect(markup).toContain('P10');
    expect(markup).toContain('P90');
  });

  it('surfaces a run error and always offers an Exit control', () => {
    view.state.ensembleStatus = 'idle';
    view.state.ensembleError = 'Place at least one ignition marker before running.';
    const markup = renderToStaticMarkup(createElement(EnsembleBar));
    expect(markup).toContain('Place at least one ignition marker before running.');
    expect(markup).toContain('EXIT');
  });
});
