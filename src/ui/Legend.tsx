import { useSimStore } from '../state/store';
import { FUEL_GROUPS } from '../engine/types';
import { Toggle } from './controls/Toggle';

const GROUP_ORDER = [
  'grass',
  'grass_shrub',
  'shrub',
  'timber_understory',
  'timber_litter',
  'slash',
  'water',
  'developed',
  'barren',
] as const;

export function Legend() {
  const fuelOverlay = useSimStore((s) => s.fuelOverlay);
  const setFuelOverlay = useSimStore((s) => s.setFuelOverlay);

  return (
    <div className="legend">
      <div className="legend-head">
        <span className="legend-title">LEGEND</span>
        <span className="legend-toggle">
          <span>FUEL TINT</span>
          <Toggle checked={fuelOverlay} label="Show fuel overlay" onChange={setFuelOverlay} />
        </span>
      </div>
      <div className="legend-row">
        <span className="lg-chip">
          <span className="lg-swatch lg-active" /> ACTIVE FIRE
        </span>
        <span className="lg-chip">
          <span className="lg-swatch" style={{ background: 'rgb(24,19,15)' }} /> BURNED
        </span>
      </div>
      {fuelOverlay && (
        <div className="legend-row">
          {GROUP_ORDER.map((key) => {
            const g = FUEL_GROUPS[key];
            return (
              <span className="lg-chip" key={key}>
                <span
                  className="lg-swatch"
                  style={{ background: `rgb(${g.color[0]},${g.color[1]},${g.color[2]})` }}
                />
                {g.label.toUpperCase()}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
