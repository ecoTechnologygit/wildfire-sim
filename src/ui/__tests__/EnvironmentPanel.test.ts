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
import { ENV_FIELD_EFFECTS, envFieldBadgeText, envFieldTooltip } from '../../engine/envEffects';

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

describe('EnvironmentPanel per-control effect badges', () => {
  it('renders SPREAD + RISK on both wind controls and RISK ONLY on humidity/temperature, driven by the declared record', () => {
    const markup = renderToStaticMarkup(createElement(EnvironmentPanel));

    const windBadge = envFieldBadgeText(ENV_FIELD_EFFECTS.windSpeedMps);
    const riskOnlyBadge = envFieldBadgeText(ENV_FIELD_EFFECTS.relHumidityPct);
    expect(windBadge).toBe('SPREAD + RISK');
    expect(riskOnlyBadge).toBe('RISK ONLY');

    // WindDial (windFromDeg) + WIND SPEED slider (windSpeedMps) both declare spread consumers.
    expect(markup.split(windBadge).length - 1).toBe(2);
    // REL. HUMIDITY + AIR TEMP are the two declared risk-only fields.
    expect(markup.split(riskOnlyBadge).length - 1).toBe(2);
  });

  it("names the concrete consumers in each control's tooltip, with a pointer to the gridMET/Nelson moisture provider", () => {
    const markup = renderToStaticMarkup(createElement(EnvironmentPanel));

    expect(markup).toContain('Rothermel midflame wind speed/direction');
    expect(markup).toContain('ember transport');
    expect(markup).toContain('terrain wind solve');
    expect(markup).toContain('gridMET/Nelson');

    const humidityTooltip = envFieldTooltip('relHumidityPct', ENV_FIELD_EFFECTS.relHumidityPct);
    const tempTooltip = envFieldTooltip('airTempC', ENV_FIELD_EFFECTS.airTempC);
    expect(humidityTooltip).toContain('no spread model consumer');
    expect(markup).toContain('no spread model consumer');
    expect(tempTooltip).toContain('gridMET/Nelson');
  });

  it('gives risk-only controls a badge class visibly distinct from spread controls', () => {
    const markup = renderToStaticMarkup(createElement(EnvironmentPanel));

    expect(markup).toContain('badge-env-spread');
    expect(markup).toContain('badge-env-risk-only');
  });
});
