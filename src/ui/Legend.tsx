import { useSimStore, type DisplayMode } from '../state/store';
import { FUEL_GROUPS } from '../engine/types';
import { elevationLegendTicks } from './elevationLayer';
import { MOISTURE_SCALES, type MoistureClass } from './moistureLayer';
import { FIRE_OUTPUT_QUANTITIES, fireOutputLegendTicks } from './fireOutputsLayer';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE } from '../engine/spotting';
import { CROWN_INITIATION_DISCLOSURE, CROWN_MIXED_VINTAGE_PROVENANCE } from '../engine/crown';

const GROUP_ORDER = [
  'grass', 'grass_shrub', 'shrub', 'timber_understory', 'timber_litter', 'slash', 'water', 'developed', 'barren',
] as const;

const MODES: readonly { value: DisplayMode; label: string }[] = [
  { value: 'base', label: 'BASE MAP' },
  { value: 'fuel', label: 'FUELS' },
  { value: 'elevation', label: 'ELEVATION' },
  { value: 'moisture', label: 'DEAD-FUEL MOISTURE' },
  { value: 'outputs', label: 'FIRE OUTPUTS' },
];

const ENGINE_DEPENDENT_MODES: Partial<Record<DisplayMode, true>> = { elevation: true, moisture: true, outputs: true };

export function Legend() {
  const appMode = useSimStore((state) => state.mode);
  const ensembleLayer = useSimStore((state) => state.ensembleLayer);
  const ensembleArrivalQuantile = useSimStore((state) => state.ensembleArrivalQuantile);
  const ensembleAggregate = useSimStore((state) => state.ensembleAggregate);
  const ensembleManifest = useSimStore((state) => state.ensembleManifest);
  const displayMode = useSimStore((state) => state.displayMode);
  const setDisplayMode = useSimStore((state) => state.setDisplayMode);
  const engineStatus = useSimStore((state) => state.engineStatus);
  const elevationScale = useSimStore((state) => state.elevationScale);
  const moistureClass = useSimStore((state) => state.moistureClass);
  const setMoistureClass = useSimStore((state) => state.setMoistureClass);
  const moistureData = useSimStore((state) => state.moistureData);
  const fireOutputQuantity = useSimStore((state) => state.fireOutputQuantity);
  const setFireOutputQuantity = useSimStore((state) => state.setFireOutputQuantity);
  const hoveredFireOutputCell = useSimStore((state) => state.hoveredFireOutputCell);
  const simMinutes = useSimStore((state) => (state.displayMode === 'outputs' ? state.stats.simMinutes : 0));
  const spottingEnabled = useSimStore((state) => state.spottingEnabled);
  const spottingData = useSimStore((state) => state.spottingData);
  const spottingTransportDisclosure = useSimStore((state) => state.spottingTransportDisclosure);
  const spottingAlbiniApproximationDisclosure = useSimStore((state) => state.spottingAlbiniApproximationDisclosure ?? FBFM40_ALBINI_APPROXIMATION_DISCLOSURE);
  const elevationSelectedButBlocked = displayMode === 'elevation' && engineStatus !== 'ready';
  const showElevation = displayMode === 'elevation' && engineStatus === 'ready' && elevationScale;
  const showMoisture = displayMode === 'moisture' && engineStatus === 'ready' && moistureData?.mode === 'ready';
  const showOutputs = displayMode === 'outputs' && engineStatus === 'ready';
  const activeQuantity = FIRE_OUTPUT_QUANTITIES.find((q) => q.value === fireOutputQuantity) ?? FIRE_OUTPUT_QUANTITIES[0];
  const selectedProvenance = moistureClass === '1h' ? moistureData?.provenance?.oneHour : moistureClass === '10h' ? moistureData?.provenance?.tenHour : moistureData?.provenance?.hundredHour;

  return (
    <div className="legend">
      <div className="legend-head">
        <span className="legend-title">LEGEND</span>
        <div className="display-modes" role="radiogroup" aria-label="Base data display">
          {MODES.map((mode) => {
            const disabled = ENGINE_DEPENDENT_MODES[mode.value] && engineStatus !== 'ready' && displayMode !== mode.value;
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
      {appMode === 'ensemble' ? (
        <div className="legend-row" aria-label="Ensemble aggregate layer legend">
          {ensembleLayer === 'probability' ? (
            <>
              <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(255,120,40)' }} /> P(IGNITED BY HORIZON)</span>
              <span className="lg-chip">FRACTION OF {ensembleAggregate?.memberCount ?? ensembleManifest?.memberCount ?? '—'} MEMBERS IGNITED; STILL-BURNING-AT-HORIZON COUNTS AS IGNITED</span>
            </>
          ) : (
            <>
              <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(90,180,220)' }} /> EARLY ARRIVAL</span>
              <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(220,90,60)' }} /> LATE ARRIVAL</span>
              <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(40,44,52)' }} /> MASKED — NEVER IGNITED OR BELOW {ensembleAggregate?.supportThreshold ?? ensembleManifest?.supportThreshold ?? '—'}-MEMBER SUPPORT</span>
              <span className="lg-chip">ARRIVAL {ensembleArrivalQuantile.toUpperCase()} · NEAREST-RANK, CONDITIONAL ON IGNITION</span>
            </>
          )}
        </div>
      ) : appMode === 'detections' ? (
        <div className="legend-row" aria-label="Detections candidate legend">
          <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(255,210,63)' }} /> CANDIDATE (ACCEPTED)</span>
          <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(74,80,88)' }} /> CANDIDATE (REJECTED)</span>
          <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(43,47,54)', borderColor: 'rgb(136,146,160)' }} /> EXCLUDED — UNBURNABLE AT CONFIRM</span>
          <span className="lg-chip">SCAN×TRACK FOOTPRINT ELLIPSE IS DISPLAY-ONLY · IGNITION IS ALWAYS CENTER-CELL</span>
        </div>
      ) : (
        <>
          <div className="legend-row" aria-label="Fire state legend">
            <span className="lg-chip"><span className="lg-swatch lg-active" /> ACTIVE FIRE</span>
            <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(24,19,15)' }} /> BURNED</span>
          </div>
          <div className="legend-row" aria-label="Crown initiation diagnostic legend">
            <span className="lg-chip"><span className="lg-swatch" style={{ background: 'rgb(255,64,210)' }} /> CROWN-INITIATED SOURCE</span>
            <span className="lg-chip">{CROWN_INITIATION_DISCLOSURE}</span>
            <span className="lg-chip">{CROWN_MIXED_VINTAGE_PROVENANCE}</span>
          </div>
        </>
      )}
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
      {spottingEnabled && (
        <div className="legend-row" aria-label="Ember spotting provenance">
          <span className="lg-chip">EMBER SPOTTING · {spottingData.mode.toUpperCase()}</span>
          <span className="lg-chip">GROUP-LEVEL ELIGIBILITY</span>
          <span className="lg-chip">{spottingTransportDisclosure}</span>
          <span className="lg-chip">{spottingAlbiniApproximationDisclosure}</span>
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
      {showMoisture && (
        <div className="moisture-legend" aria-label="Dead-fuel moisture percent dry mass scale">
          <div className="moisture-classes" role="radiogroup" aria-label="Dead-fuel moisture class">
            {(['1h', '10h', '100h'] as const).map((value: MoistureClass) => (
              <button type="button" role="radio" aria-checked={moistureClass === value} key={value} onClick={() => setMoistureClass(value)}>{value.toUpperCase()}</button>
            ))}
          </div>
          <span className="elevation-legend-title">{moistureClass.toUpperCase()} DEAD-FUEL MOISTURE · % DRY MASS</span>
          <div className="elevation-ticks">
            <span className="lg-chip">{MOISTURE_SCALES[moistureClass].min}%</span>
            <span className="lg-chip">{MOISTURE_SCALES[moistureClass].max}%</span>
          </div>
          <div>
            {selectedProvenance
              ? `${selectedProvenance.kind.toUpperCase()} · ${selectedProvenance.source} · VALID ${new Date(selectedProvenance.validTimeMs).toISOString()} · AGE ${(selectedProvenance.ageMs / 3_600_000).toFixed(1)}H`
              : 'SOURCE PROVENANCE UNAVAILABLE'}
          </div>
          {moistureData.livePolicy === 'degraded' && !moistureData.replay && <strong>DEGRADED LIVE · 100H GRIDMET ≤72H · NOT FOR OPERATIONAL DECISIONS</strong>}
          {moistureData.replay && <strong>REPLAY · {moistureData.snapshotId} · ORIGINAL {moistureData.livePolicy?.toUpperCase() ?? 'VERIFIED'} LIVE POLICY</strong>}
        </div>
      )}
      {showOutputs && (
        <div className="fire-outputs-legend" aria-label="Fire outputs quantity scale">
          <div className="moisture-classes" role="radiogroup" aria-label="Fire outputs quantity">
            {FIRE_OUTPUT_QUANTITIES.map((quantity) => (
              <button
                type="button"
                role="radio"
                aria-checked={fireOutputQuantity === quantity.value}
                key={quantity.value}
                onClick={() => setFireOutputQuantity(quantity.value)}
              >
                {quantity.label}
              </button>
            ))}
          </div>
          <span className="elevation-legend-title">{activeQuantity.label} · {activeQuantity.unit.toUpperCase()}</span>
          <div className="elevation-ticks">
            {fireOutputLegendTicks(fireOutputQuantity, simMinutes).map((tick) => (
              <span className="lg-chip" key={tick.value}>
                <span className="lg-swatch" style={{ background: tick.color }} />{tick.label} {activeQuantity.unit}
              </span>
            ))}
          </div>
          <div className="fire-outputs-formula">{activeQuantity.formula}</div>
          <div className="fire-outputs-hover" role="status" aria-label="Hovered fire outputs cell">
            {hoveredFireOutputCell
              ? FIRE_OUTPUT_QUANTITIES.map((quantity) => {
                const value = hoveredFireOutputCell.values[quantity.value];
                return `${quantity.label} ${Number.isFinite(value) ? `${value.toFixed(2)} ${quantity.unit}` : 'NO DATA'}`;
              }).join(' · ')
              : 'HOVER A BURNED CELL FOR EXACT VALUES'}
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
