import { useSimStore } from '../../state/store';
import { PUBLIC_SOURCES } from '../../engine/data/sources';
import { originBadgeClass, originBadgeText, originBadgeTooltip } from '../../engine/calibration/provenance';
import { Slider } from '../controls/Slider';
import { Toggle } from '../controls/Toggle';

export function FactorsPanel() {
  const factors = useSimStore((s) => s.factors);
  const fuelData = useSimStore((s) => s.fuelData);
  const setFactorEnabled = useSimStore((s) => s.setFactorEnabled);
  const setFactorWeight = useSimStore((s) => s.setFactorWeight);

  return (
    <section className="panel">
      <header className="panel-head">
        <h2 className="panel-title">SPREAD FACTORS</h2>
        <span className="panel-sub">{factors.filter((f) => f.enabled).length}/{factors.length} ACTIVE</span>
      </header>

      <div className="factor-list">
        {factors.map((f) => {
          // The fuel factor's provenance is dynamic: LANDFIRE live vs. synthetic fallback.
          const mode = f.id === 'fuel' ? fuelData.mode : f.sourceMode;
          const title = f.id === 'fuel' ? `${f.sourceName} — ${fuelData.detail}` : f.sourceName;
          return (
          <div className={`factor${f.enabled ? '' : ' is-off'}`} key={f.id}>
            <Toggle
              checked={f.enabled}
              label={`Enable ${f.label} factor`}
              onChange={(on) => setFactorEnabled(f.id, on)}
            />
            <div className="factor-body">
              <div className="factor-name-row">
                <span className="factor-name">{f.label.toUpperCase()}</span>
                <span className={`badge badge-${mode}`} title={title}>
                  {mode.toUpperCase()}
                </span>
              </div>
              <p className="factor-desc">{f.description}</p>
              <Slider
                label="WEIGHT"
                value={f.weight}
                min={0}
                max={1}
                step={0.05}
                display={f.weight.toFixed(2)}
                disabled={!f.enabled}
                badge={{ text: originBadgeText(f.origin), className: originBadgeClass(f.origin), title: originBadgeTooltip(f.origin) }}
                onChange={(w) => setFactorWeight(f.id, w)}
              />
            </div>
          </div>
          );
        })}
      </div>

      <p className="panel-note">
        Extension point: implement <code>SpreadFactor</code> and pass it to the engine — the panel,
        weights and provenance badges pick it up automatically.
      </p>

      <details className="sources">
        <summary>PLANNED PUBLIC DATA SOURCES</summary>
        <ul>
          {PUBLIC_SOURCES.map((s) => (
            <li key={s.key}>
              <a href={s.url} target="_blank" rel="noreferrer">
                {s.name}
              </a>
              <span>{s.provides}</span>
              <span className="sources-consumer">→ {s.consumer}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
