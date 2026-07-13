import { useSimStore } from '../../state/store';
import { Slider } from '../controls/Slider';

export function SimulationPanel() {
  const gridInfo = useSimStore((s) => s.gridInfo);
  const spreadScale = useSimStore((s) => s.spreadScale);
  const fuelData = useSimStore((s) => s.fuelData);
  const elevationData = useSimStore((s) => s.elevationData);
  const moistureData = useSimStore((s) => s.moistureData);
  const moistureSnapshots = useSimStore((s) => s.moistureSnapshots) ?? [];
  const setSpreadScale = useSimStore((s) => s.setSpreadScale);
  const rerollSeed = useSimStore((s) => s.rerollSeed);
  const captureViewArea = useSimStore((s) => s.captureViewArea);
  const refreshMoistureSnapshots = useSimStore((s) => s.refreshMoistureSnapshots);
  const replayMoistureSnapshot = useSimStore((s) => s.replayMoistureSnapshot);
  const deleteMoistureSnapshot = useSimStore((s) => s.deleteMoistureSnapshot);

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
      <div className="ctl-row">
        <span className="ctl-label">MOISTURE-INPUT REPLAY</span>
        <button type="button" className="mini-btn" onClick={() => void refreshMoistureSnapshots?.()}>REFRESH LOCAL</button>
      </div>
      {moistureSnapshots.map((snapshot) => (
        <div className="ctl-row" key={snapshot.id}>
          <span className="ctl-value ctl-detail">{new Date(snapshot.requestedTimeMs).toISOString()} · {snapshot.geometry.bbox.west.toFixed(2)},{snapshot.geometry.bbox.south.toFixed(2)}–{snapshot.geometry.bbox.east.toFixed(2)},{snapshot.geometry.bbox.north.toFixed(2)} · {snapshot.id}</span>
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
