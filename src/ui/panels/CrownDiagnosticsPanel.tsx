import { useSimStore } from '../../state/store';
import {
  CROWN_EVENT_CAPACITY,
  CROWN_INITIATION_DISCLOSURE,
  CROWN_MIXED_VINTAGE_PROVENANCE,
  VAN_WAGNER_1977_CITATION,
  VAN_WAGNER_CRITICAL_INTENSITY_EQUATION,
} from '../../engine/crown';

export function CrownDiagnosticsPanel() {
  const crownData = useSimStore((state) => state.crownData) ?? {
    mode: 'unavailable' as const,
    detail: 'LF2022 CBH unavailable',
    coveredBurnableCells: 0,
  };
  const events = useSimStore((state) => state.crownEvents) ?? [];
  return (
    <section className="panel crown-diagnostics-panel" aria-label="Crown initiation diagnostics">
      <div className="panel-head">
        <h2>CROWN INITIATION</h2>
        <span className={`badge badge-${crownData.mode}`}>{crownData.mode.toUpperCase()}</span>
      </div>
      <strong>{CROWN_INITIATION_DISCLOSURE}</strong>
      <div className="ctl-row">
        <span className="ctl-label">PROVENANCE</span>
        <span className="ctl-value ctl-detail">{CROWN_MIXED_VINTAGE_PROVENANCE}</span>
      </div>
      <div className="ctl-row">
        <span className="ctl-label">THRESHOLD</span>
        <span className="ctl-value ctl-detail">{VAN_WAGNER_CRITICAL_INTENSITY_EQUATION} · ROTHERMEL BYRAM MW/M × 1,000 → KW/M</span>
      </div>
      <div className="ctl-row">
        <span className="ctl-label">EVENTS</span>
        <span className="ctl-value">{events.length} / {CROWN_EVENT_CAPACITY.toLocaleString('en-US')} retained</span>
      </div>
      <div className="ctl-row" role={crownData.mode === 'unavailable' ? 'status' : undefined}>
        <span className="ctl-value ctl-detail">{crownData.detail} · {crownData.coveredBurnableCells.toLocaleString('en-US')} BURNABLE CELLS COVERED</span>
      </div>
      {events.slice(-8).reverse().map((event, index) => (
        <div className="ctl-row" key={`${event.tick}-${event.sourceCell}-${index}`}>
          <span className="ctl-value ctl-detail">
            T{event.tick} · SOURCE {event.sourceCell} · CBH {Number.isFinite(event.canopyBaseHeightM) ? event.canopyBaseHeightM.toFixed(1) : 'N/A'} M · BYRAM {Number.isFinite(event.byramIntensityMWPerM) ? event.byramIntensityMWPerM.toFixed(4) : 'N/A'} MW/M · ICRIT {Number.isFinite(event.criticalIntensityKWPerM) ? event.criticalIntensityKWPerM.toFixed(4) : 'N/A'} KW/M · {event.reason.toUpperCase()} · {event.provenance}
          </span>
        </div>
      ))}
      <small>{VAN_WAGNER_1977_CITATION}</small>
    </section>
  );
}
