import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    stats: { tick: 0, simMinutes: 0, burningCount: 0, burnedCount: 0, ignitedThisTick: 0, footprintHa: 0 },
    risk: { score: 51, band: 'HIGH' },
    running: false,
    weatherSampleLabel: 'GRID CENTER',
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
});
