import { useSimStore, type DisplayMode } from '../state/store';
import { FUEL_GROUPS } from '../engine/types';
import { elevationLegendTicks } from './elevationLayer';

const GROUP_ORDER = [
  'grass', 'grass_shrub', 'shrub', 'timber_understory', 'timber_litter', 'slash', 'water', 'developed', 'barren',
] as const;

const MODES: readonly { value: DisplayMode; label: string }[] = [
  { value: 'base', label: 'BASE MAP' },
  { value: 'fuel', label: 'FUELS' },
  { value: 'elevation', label: 'ELEVATION' },
];

export function Legend() {
  const displayMode = useSimStore((state) => state.displayMode);
  const setDisplayMode = useSimStore((state) => state.setDisplayMode);
  const engineStatus = useSimStore((state) => state.engineStatus);
  const elevationScale = useSimStore((state) => state.elevationScale);
  const elevationSelectedButBlocked = displayMode === 'elevation' && engineStatus !== 'ready';
  const showElevation = displayMode === 'elevation' && engineStatus === 'ready' && elevationScale;

  return (
    <div className="legend">
      <div className="legend-head">
        <span className="legend-title">LEGEND</span>
        <div className="display-modes" role="radiogroup" aria-label="Base data display">
          {MODES.map((mode) => {
            const disabled = mode.value === 'elevation' && engineStatus !== 'ready' && displayMode !== 'elevation';
            return (
              <button
                key={mode.value}
                type="button"
                role="radio"
                aria-checked={displayMode === mode.value}
                disabled={disabled}
                className={`display-mode${displayMode === mode.value ? ' is-selected' : ''}`}
                onClick={() => setDisplayMode(mode.value)}
              >
                {mode.label}
                {mode.value === 'elevation' && displayMode === 'elevation' && engineStatus !== 'ready'
                  ? ` · ${engineStatus.toUpperCase()}`
                  : ''}
              </button>
            );
          })}
        </div>
      </div>
      <div className="legend-row" aria-label="Fire state legend">
        <span className="lg-chip"><span className="lg-swatch lg-active" /> ACTIVE FIRE</span>
        <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(24,19,15)' }} /> BURNED</span>
      </div>
      {displayMode === 'fuel' && (
        <div className="legend-row" aria-label="LANDFIRE fuel groups">
          {GROUP_ORDER.map((key) => {
            const group = FUEL_GROUPS[key];
            return (
              <span className="lg-chip" key={key}>
                <span className="lg-swatch" style={{ background: `rgb(${group.color[0]},${group.color[1]},${group.color[2]})` }} />
                {group.label.toUpperCase()}
              </span>
            );
          })}
        </div>
      )}
      {showElevation && (
        <div className="elevation-legend" aria-label="Elevation local scale in meters">
          <span className="elevation-legend-title">ELEVATION · LOCAL SCALE</span>
          <div className="elevation-ticks">
            {elevationLegendTicks(elevationScale.minM, elevationScale.maxM).map((tick) => (
              <span className="lg-chip" key={`${tick.valueM}`}>
                <span className="lg-swatch" style={{ background: tick.color }} />{tick.label}
              </span>
            ))}
          </div>
        </div>
      )}
      {elevationSelectedButBlocked && (
        <div className="elevation-blocked" role="status">
          ELEVATION {engineStatus.toUpperCase()} · BASE MAP SHOWN UNTIL CURRENT GRID IS READY
        </div>
      )}
    </div>
  );
}
