import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    displayMode: 'base' as 'base' | 'fuel' | 'elevation',
    engineStatus: 'loading' as 'loading' | 'ready' | 'error',
    elevationScale: null as null | { minM: number; maxM: number },
    setDisplayMode: vi.fn(),
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { Legend } from '../Legend';

beforeEach(() => view.state.setDisplayMode.mockReset());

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
});
