import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    mode: 'live' as 'live' | 'ensemble' | 'detections',
    ensembleLayer: 'probability' as 'probability' | 'arrival',
    ensembleArrivalQuantile: 'p50' as 'p10' | 'p50' | 'p90',
    ensembleAggregate: null as null | { memberCount: number; supportThreshold: number },
    ensembleManifest: null as null | { memberCount: number; supportThreshold: number },
    displayMode: 'base' as 'base' | 'fuel' | 'elevation' | 'moisture' | 'outputs',
    engineStatus: 'loading' as 'loading' | 'ready' | 'error',
    elevationScale: null as null | { minM: number; maxM: number },
    moistureClass: '1h' as '1h' | '10h' | '100h',
    moistureData: { mode: 'ready' as 'loading' | 'ready' | 'error' | 'replay-unavailable', replay: false, snapshotId: 'snapshot-a', nbmValidHourMs: Date.UTC(2026, 5, 1, 12), gridMetValidDayMs: Date.UTC(2026, 5, 1), provenance: { oneHour: { kind: 'derived' as const, source: 'PREPARED NBM + PINNED NFDRS4', validTimeMs: Date.UTC(2026, 5, 1, 12), ageMs: 0 }, tenHour: { kind: 'derived' as const, source: 'PREPARED NBM + PINNED NFDRS4', validTimeMs: Date.UTC(2026, 5, 1, 12), ageMs: 0 }, hundredHour: { kind: 'direct' as const, source: 'PREPARED GRIDMET DIRECT', validTimeMs: Date.UTC(2026, 5, 1), ageMs: 0 } } },
    fireOutputQuantity: 'arrival' as 'arrival' | 'intensity' | 'flameLength' | 'ros' | 'duration',
    hoveredFireOutputCell: null as null | { row: number; col: number; values: Record<string, number> },
    stats: { simMinutes: 42 },
    spottingEnabled: true,
    spottingData: { mode: 'ready' as const },
    spottingTransportDisclosure: 'RESEARCH-ONLY · SPHERICAL-PROXY' as const,
    spottingAlbiniApproximationDisclosure: 'FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION' as const,
    setDisplayMode: vi.fn(),
    setMoistureClass: vi.fn(),
    setFireOutputQuantity: vi.fn(),
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { Legend } from '../Legend';

beforeEach(() => {
  view.state.setDisplayMode.mockReset();
  view.state.setMoistureClass.mockReset();
  view.state.setFireOutputQuantity.mockReset();
  view.state.moistureClass = '1h';
  view.state.moistureData.replay = false;
  view.state.mode = 'live';
  view.state.ensembleLayer = 'probability';
  view.state.ensembleArrivalQuantile = 'p50';
  view.state.ensembleAggregate = null;
  view.state.ensembleManifest = null;
  view.state.fireOutputQuantity = 'arrival';
  view.state.hoveredFireOutputCell = null;
  view.state.stats = { simMinutes: 42 };
});

describe('exclusive base data legend', () => {
  it('renders an accessible three-option selector and disables new elevation while loading', () => {
    view.state.displayMode = 'base';
    view.state.engineStatus = 'loading';
    view.state.elevationScale = null;
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('role="radiogroup"');
    expect(markup).toContain('BASE MAP');
    expect(markup).toContain('FUELS');
    expect(markup).toContain('ELEVATION');
    expect(markup).toMatch(/disabled=""[^>]*>ELEVATION/);
    expect(markup).toContain('ACTIVE FIRE');
    expect(markup).toContain('BURNED');
    expect(markup).not.toContain('ELEVATION · LOCAL SCALE');
  });

  it('keeps requested elevation selected with loading/error disclosure but no tint legend', () => {
    view.state.displayMode = 'elevation';
    view.state.engineStatus = 'error';
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('ELEVATION · ERROR');
    expect(markup).toContain('BASE MAP SHOWN UNTIL CURRENT GRID IS READY');
    expect(markup).not.toContain('ELEVATION · LOCAL SCALE');
    expect(markup).toContain('ACTIVE FIRE');
  });

  it('shows five meter ticks and local-scale warning only for ready elevation', () => {
    view.state.displayMode = 'elevation';
    view.state.engineStatus = 'ready';
    view.state.elevationScale = { minM: -100, maxM: 300 };
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('ELEVATION · LOCAL SCALE');
    for (const label of ['-100 m', '0 m', '100 m', '200 m', '300 m']) expect(markup).toContain(label);
    expect(markup).not.toContain('GRASS/SHRUB');
    expect(markup).toContain('ACTIVE FIRE');
  });

  it('shows categorical fuel labels only in fuel mode', () => {
    view.state.displayMode = 'fuel';
    view.state.engineStatus = 'ready';
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('GRASS-SHRUB');
    expect(markup).not.toContain('ELEVATION · LOCAL SCALE');
  });
  it('shows fixed units, class controls, valid time, derived/direct provenance, and replay identity', () => {
    view.state.displayMode = 'moisture';
    view.state.engineStatus = 'ready';
    let markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('1H DEAD-FUEL MOISTURE · % DRY MASS');
    expect(markup).toContain('0%'); expect(markup).toContain('85%');
    expect(markup).toContain('DERIVED · PREPARED NBM + PINNED NFDRS4');
    view.state.moistureClass = '100h'; view.state.moistureData.replay = true;
    markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('40%'); expect(markup).toContain('DIRECT · PREPARED GRIDMET DIRECT');
    expect(markup).toContain('REPLAY · snapshot-a');
  });
  it('labels the FBFM40-to-Albini policy as a non-operational approximation while retaining EVT and transport qualifiers', () => {
    view.state.displayMode = 'base';
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('GROUP-LEVEL ELIGIBILITY');
    expect(markup).toContain('RESEARCH-ONLY · SPHERICAL-PROXY');
    expect(markup).toContain('FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION');
  });
  it('labels crown-source rendering as mixed-vintage initiation diagnosis rather than crown spread', () => {
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('CROWN-INITIATED SOURCE');
    expect(markup).toContain('INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL');
    expect(markup).toContain('MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION');
  });
});

describe('ensemble mode legend', () => {
  it('describes the probability layer and hides live-only fire/crown rows while in Ensemble mode', () => {
    view.state.mode = 'ensemble';
    view.state.ensembleLayer = 'probability';
    view.state.ensembleAggregate = { memberCount: 64, supportThreshold: 7 };
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('P(IGNITED BY HORIZON)');
    expect(markup).toContain('FRACTION OF 64 MEMBERS IGNITED');
    expect(markup).not.toContain('ACTIVE FIRE');
  });

  it('describes the arrival layer, the active quantile, and the support-mask threshold', () => {
    view.state.mode = 'ensemble';
    view.state.ensembleLayer = 'arrival';
    view.state.ensembleArrivalQuantile = 'p90';
    view.state.ensembleAggregate = { memberCount: 64, supportThreshold: 7 };
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('ARRIVAL P90');
    expect(markup).toContain('MASKED — NEVER IGNITED OR BELOW 7-MEMBER SUPPORT');
  });
});

describe('detections mode legend', () => {
  it('describes candidate/excluded markers and discloses the footprint ellipse as display-only, hiding live-only rows', () => {
    view.state.mode = 'detections';
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('CANDIDATE (ACCEPTED)');
    expect(markup).toContain('CANDIDATE (REJECTED)');
    expect(markup).toContain('EXCLUDED — UNBURNABLE AT CONFIRM');
    expect(markup).toContain('DISPLAY-ONLY');
    expect(markup).not.toContain('ACTIVE FIRE');
  });
});

describe('fire outputs mode legend', () => {
  it('disables the mode while loading and switches quantities with correct units and citation', () => {
    view.state.displayMode = 'base';
    view.state.engineStatus = 'loading';
    let markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('FIRE OUTPUTS');
    expect(markup).toMatch(/disabled=""[^>]*>FIRE OUTPUTS/);

    view.state.displayMode = 'outputs';
    view.state.engineStatus = 'ready';
    markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('ARRIVAL TIME · MIN');
    expect(markup).toContain('ignitionTick × minutesPerTick');
    expect(markup).toContain('HOVER A BURNED CELL FOR EXACT VALUES');

    view.state.fireOutputQuantity = 'flameLength';
    markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('FLAME LENGTH · M');
    expect(markup).toContain('Byram (1959)');
  });

  it('shows exact hovered-cell values with no-data made explicit', () => {
    view.state.displayMode = 'outputs';
    view.state.engineStatus = 'ready';
    view.state.hoveredFireOutputCell = {
      row: 3,
      col: 4,
      values: { arrival: 12, intensity: Number.NaN, flameLength: Number.NaN, ros: Number.NaN, duration: 6 },
    };
    const markup = renderToStaticMarkup(createElement(Legend));
    expect(markup).toContain('ARRIVAL TIME 12.00 min');
    expect(markup).toContain('FIRELINE INTENSITY NO DATA');
    expect(markup).toContain('BURN DURATION 6.00 min');
  });
});
