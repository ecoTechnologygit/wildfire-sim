import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    env: { windSpeedMps: 4, windFromDeg: 225, relHumidityPct: 35, airTempC: 24 },
    environmentMode: 'manual' as const,
    weatherStatus: 'error' as const,
    weatherError: 'Open-Meteo returned 24 of 25 requested locations' as string | null,
    weatherSampleLabel: 'GRID CENTER',
    setEnvField: vi.fn(),
    fetchLiveWeather: vi.fn(),
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { EnvironmentPanel } from '../panels/EnvironmentPanel';

describe('EnvironmentPanel weather errors', () => {
  it('renders the concrete fetch error together with the manual fallback', () => {
    const markup = renderToStaticMarkup(createElement(EnvironmentPanel));

    expect(markup).toContain('Open-Meteo returned 24 of 25 requested locations');
    expect(markup).toContain('MANUAL CONTROLS AVAILABLE');
    expect(markup).toContain('role="alert"');
  });

  it('does not render an alert when there is no weather error', () => {
    view.state.weatherError = null;

    const markup = renderToStaticMarkup(createElement(EnvironmentPanel));

    expect(markup).not.toContain('role="alert"');
  });
});
