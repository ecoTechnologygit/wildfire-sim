import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    detectionFilters: { cutoffMs: Date.UTC(2026, 6, 16, 9, 5), includeLowConfidence: false },
    detectionCandidates: [] as {
      rowIndex: number; lat: number; lng: number; acqMs: number; confidence: 'low' | 'nominal' | 'high';
      scanKm: number; trackKm: number; satellite: string; frp: number; daynight: 'D' | 'N'; cell: number;
    }[],
    detectionRejectedRows: [] as number[],
    detectionMalformedCount: 0,
    detectionExcludedCutoffCount: 0,
    detectionExcludedLowConfidenceCount: 0,
    detectionExcludedOobCount: 0,
    detectionStatus: 'idle' as 'idle' | 'parsing' | 'ready' | 'error',
    detectionError: null as string | null,
    importDetectionsCsv: vi.fn(),
    setDetectionCutoffMs: vi.fn(),
    setDetectionIncludeLowConfidence: vi.fn(),
    toggleDetectionCandidate: vi.fn(),
    confirmDetections: vi.fn(),
    exitDetectionsMode: vi.fn(),
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { DetectionsBar } from '../DetectionsBar';

describe('DetectionsBar inspection flow and mode chrome', () => {
  it('shows only the import control before a CSV is loaded', () => {
    view.state.detectionStatus = 'idle';
    view.state.detectionCandidates = [];
    const markup = renderToStaticMarkup(createElement(DetectionsBar));
    expect(markup).toContain('IMPORT CSV');
    expect(markup).not.toContain('CUTOFF (UTC)');
    expect(markup).not.toContain('CONFIRM');
    expect(markup).toContain('EXIT');
  });

  it('lists every candidate with an individually rejectable toggle and surfaces exclusion counts', () => {
    view.state.detectionStatus = 'ready';
    view.state.detectionCandidates = [
      { rowIndex: 0, lat: 39.76, lng: -121.6, acqMs: Date.UTC(2026, 6, 16, 9, 5), confidence: 'high', scanKm: 0.4, trackKm: 0.36, satellite: 'N', frp: 12, daynight: 'D', cell: 5 },
      { rowIndex: 1, lat: 39.77, lng: -121.61, acqMs: Date.UTC(2026, 6, 16, 9, 6), confidence: 'nominal', scanKm: 0.4, trackKm: 0.36, satellite: 'N', frp: 9, daynight: 'D', cell: 6 },
    ];
    view.state.detectionRejectedRows = [1];
    view.state.detectionMalformedCount = 2;
    view.state.detectionExcludedOobCount = 3;
    const markup = renderToStaticMarkup(createElement(DetectionsBar));
    expect(markup).toContain('CUTOFF (UTC)');
    expect(markup).toContain('1/2 ACCEPTED');
    expect(markup).toContain('2 MALFORMED');
    expect(markup).toContain('3 OUT-OF-BOUNDS');
    expect(markup).toMatch(/ACCEPTED<\/button>/);
    expect(markup).toMatch(/REJECTED<\/button>/);
    expect(markup).toContain('CONFIRM');
  });

  it('surfaces an import error and always offers an Exit control', () => {
    view.state.detectionStatus = 'error';
    view.state.detectionError = 'FIRMS CSV INVALID: header must contain exactly the official FIRMS columns';
    view.state.detectionCandidates = [];
    const markup = renderToStaticMarkup(createElement(DetectionsBar));
    expect(markup).toContain('FIRMS CSV INVALID');
    expect(markup).toContain('EXIT');
  });
});
