import { useSimStore } from '../../state/store';
import { Slider } from '../controls/Slider';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE } from '../../engine/spotting';
const UNAVAILABLE_SPOTTING = { mode: 'unavailable' as const, detail: 'LF2024 EVT eligibility unavailable', eligibleCells: 0, uncalibratedCells: 0 };

export function SimulationPanel() {
  const gridInfo = useSimStore((s) => s.gridInfo);
  const spreadScale = useSimStore((s) => s.spreadScale);
  const fuelData = useSimStore((s) => s.fuelData);
  const elevationData = useSimStore((s) => s.elevationData);
  const moistureData = useSimStore((s) => s.moistureData);
  const moistureLivePolicy = useSimStore((s) => s.moistureLivePolicy);
  const moistureSnapshots = useSimStore((s) => s.moistureSnapshots) ?? [];
  const spottingEnabled = useSimStore((s) => s.spottingEnabled ?? false);
  const spottingData = useSimStore((s) => s.spottingData ?? UNAVAILABLE_SPOTTING);
  const spottingTransportDisclosure = useSimStore((s) => s.spottingTransportDisclosure ?? 'RESEARCH-ONLY · SPHERICAL-PROXY');
  const spottingAlbiniApproximationDisclosure = useSimStore((s) => s.spottingAlbiniApproximationDisclosure ?? FBFM40_ALBINI_APPROXIMATION_DISCLOSURE);
  const emberEvents = useSimStore((s) => s.emberEvents ?? []);
  const setSpottingEnabled = useSimStore((s) => s.setSpottingEnabled ?? (() => undefined));
  const setSpreadScale = useSimStore((s) => s.setSpreadScale);
  const rerollSeed = useSimStore((s) => s.rerollSeed);
  const captureViewArea = useSimStore((s) => s.captureViewArea);
  const refreshMoistureSnapshots = useSimStore((s) => s.refreshMoistureSnapshots);
  const replayMoistureSnapshot = useSimStore((s) => s.replayMoistureSnapshot);
  const deleteMoistureSnapshot = useSimStore((s) => s.deleteMoistureSnapshot);
  const setMoistureLivePolicy = useSimStore((s) => s.setMoistureLivePolicy);

  return (
    <section className="panel">
      <header className="panel-head">
        <h2 className="panel-title">SIMULATION</h2>
        <span className="panel-sub">DETERMINISTIC CA</span>
      </header>

      <div className="ctl-row">
        <span className="ctl-label">AREA</span>
        <span className="ctl-value">
          {gridInfo.cols} × {gridInfo.rows} · {Math.round(gridInfo.cellSizeM)} M/CELL
        </span>
        <button type="button" className="mini-btn" onClick={captureViewArea} title="Rebuild the grid over the current map view">
          CAPTURE VIEW
        </button>
      </div>

      <div className="ctl-row">
        <span className="ctl-label">SEED</span>
        <span className="ctl-value">{gridInfo.seed}</span>
        <button type="button" className="mini-btn" onClick={rerollSeed} title="Rebuild inputs with a new simulation seed">
          NEW SEED
        </button>
      </div>

      <div className="ctl-row" title={fuelData.detail}>
        <span className="ctl-label">FUELS</span>
        <span className="ctl-value ctl-detail">{fuelData.detail}</span>
        <span className={`badge badge-${fuelData.mode}`}>{fuelData.mode.toUpperCase()}</span>
      </div>

      <div className="ctl-row" title={elevationData.detail}>
        <span className="ctl-label">ELEVATION</span>
        <span className="ctl-value ctl-detail">{elevationData.detail}</span>
        <span className={`badge badge-${elevationData.mode}`}>{elevationData.mode.toUpperCase()}</span>
      </div>
      {moistureData && (
        <div className="ctl-row" title={moistureData.detail}>
          <span className="ctl-label">DEAD-FUEL MOISTURE</span>
          <span className="ctl-value ctl-detail">{moistureData.detail}</span>
          <span className={`badge badge-${moistureData.mode}`}>{moistureData.replay ? 'REPLAY' : moistureData.mode.toUpperCase()}</span>
        </div>
      )}
      <div className="ctl-row" role="radiogroup" aria-label="100-hour gridMET freshness policy">
        <span className="ctl-label">100H LIVE POLICY</span>
        <button type="button" role="radio" aria-checked={moistureLivePolicy === 'verified'} className="mini-btn" disabled={moistureData?.replay} onClick={() => setMoistureLivePolicy('verified')}>VERIFIED ≤48H</button>
        <button type="button" role="radio" aria-checked={moistureLivePolicy === 'degraded'} className="mini-btn" disabled={moistureData?.replay} onClick={() => setMoistureLivePolicy('degraded')}>DEGRADED ≤72H</button>
      </div>
      {moistureLivePolicy === 'degraded' && !moistureData?.replay && (
        <p className="panel-note">
          DEGRADED LIVE accepts direct gridMET 100-hour moisture through 72 hours only when you explicitly select it. It remains direct gridMET data, not current observation. NOT FOR OPERATIONAL DECISIONS.
          {moistureData?.gridMetValidDayMs != null && moistureData.gridMetAgeMs != null && ` GRIDMET ${new Date(moistureData.gridMetValidDayMs).toISOString()} · ${(moistureData.gridMetAgeMs / 3_600_000).toFixed(1)}H old.`}
        </p>
      )}
      <div className="ctl-row" title={spottingData.detail}>
        <span className="ctl-label">EMBER SPOTTING</span>
        <span className="ctl-value ctl-detail">{spottingData.detail}</span>
        <label className="switch" title="Enable research-only nonlocal ember proposals">
          <input type="checkbox" checked={spottingEnabled} disabled={spottingData.mode !== 'ready'} onChange={(event) => setSpottingEnabled(event.target.checked)} />
          <span>ON</span>
        </label>
        <span className={`badge badge-${spottingData.mode}`}>{spottingData.mode.toUpperCase()}</span>
      </div>
      <p className="panel-note">
        LF2024 EVT {spottingData.eligibleCells} eligible / {spottingData.uncalibratedCells} uncalibrated burnable cells · GROUP-LEVEL ELIGIBILITY.
        Douglas-fir emission and transport are {spottingTransportDisclosure}; {spottingAlbiniApproximationDisclosure}.
      </p>
      <div className="ctl-row">
        <span className="ctl-label">EMBER EVENTS</span>
        <span className="ctl-value">{emberEvents.length} / 4,096 retained</span>
      </div>
      {emberEvents.slice(-8).reverse().map((event, index) => (
        <div className="ctl-row" key={`${event.tick}-${event.sourceCell}-${event.landingCell}-${index}`}>
          <span className="ctl-value ctl-detail">
            T{event.tick} · {event.sourceCell} → {event.landingCell} · EVT {event.evtCode} · {event.provenance} · {event.distanceM.toFixed(0)} M · {event.reason.toUpperCase()} · {event.transport} · {event.albiniModel ?? 'NO ALBINI MODEL'} · {event.albiniMapping ?? spottingAlbiniApproximationDisclosure}
          </span>
        </div>
      ))}
      <div className="ctl-row">
        <span className="ctl-label">MOISTURE-INPUT REPLAY</span>
        <button type="button" className="mini-btn" onClick={() => void refreshMoistureSnapshots?.()}>REFRESH LOCAL</button>
      </div>
      {moistureSnapshots.map((snapshot) => (
        <div className="ctl-row" key={snapshot.id}>
          <span className="ctl-value ctl-detail">{new Date(snapshot.requestedTimeMs).toISOString()} · {snapshot.geometry.bbox.west.toFixed(2)},{snapshot.geometry.bbox.south.toFixed(2)}–{snapshot.geometry.bbox.east.toFixed(2)},{snapshot.geometry.bbox.north.toFixed(2)} · {snapshot.livePolicy.toUpperCase()} LIVE · {snapshot.id}</span>
          <button type="button" className="mini-btn" onClick={() => replayMoistureSnapshot?.(snapshot.id)}>REPLAY</button>
          <button type="button" className="mini-btn" onClick={() => void deleteMoistureSnapshot?.(snapshot.id)}>DELETE</button>
        </div>
      ))}
      <p className="panel-note">Moisture-input replay restores retained source bytes only—not fuels, elevation, weather selection, ignition/fire state, RNG, or a complete simulation run. Local browser storage may be evicted.</p>


      <Slider
        label="ROS SCALE"
        value={spreadScale}
        min={0.25}
        max={3}
        step={0.05}
        display={`×${spreadScale.toFixed(2)}`}
        onChange={setSpreadScale}
      />

      <p className="panel-note">
        Spread is calibrated to Scott &amp; Burgan reference rates of spread; the scale multiplies
        every effective ROS. Same seed + area + inputs → identical outcome.
      </p>
    </section>
  );
}
