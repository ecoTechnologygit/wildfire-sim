import { useSimStore } from '../../state/store';
import { Slider } from '../controls/Slider';

export function SimulationPanel() {
  const gridInfo = useSimStore((s) => s.gridInfo);
  const spreadScale = useSimStore((s) => s.spreadScale);
  const fuelData = useSimStore((s) => s.fuelData);
  const elevationData = useSimStore((s) => s.elevationData);
  const setSpreadScale = useSimStore((s) => s.setSpreadScale);
  const rerollSeed = useSimStore((s) => s.rerollSeed);
  const captureViewArea = useSimStore((s) => s.captureViewArea);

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
