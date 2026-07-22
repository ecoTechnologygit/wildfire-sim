import { useSimStore } from '../../state/store';
import { Slider } from '../controls/Slider';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE } from '../../engine/spotting';
import { LITERATURE_ORIGIN, originBadgeClass, originBadgeText, originBadgeTooltip } from '../../engine/calibration/provenance';
const UNAVAILABLE_SPOTTING = { mode: 'unavailable' as const, detail: 'LF2024 EVT eligibility unavailable', eligibleCells: 0, uncalibratedCells: 0 };
/** Static pointer to the model card's methodology/disclosures/licensing — no bundled markdown renderer. */
const MODEL_CARD_URL = 'https://github.com/ecoTechnologygit/wildfire-sim/blob/main/docs/MODEL_CARD.md';

export function SimulationPanel() {
  const mode = useSimStore((s) => s.mode);
  const ensembleIgnitionCount = useSimStore((s) => s.ensembleIgnitionCells?.length ?? 0);
  const detectionCandidateCount = useSimStore((s) => s.detectionCandidates?.length ?? 0);
  const gridInfo = useSimStore((s) => s.gridInfo);
  const spreadScale = useSimStore((s) => s.spreadScale);
  const spreadScaleOrigin = useSimStore((s) => s.spreadScaleOrigin ?? LITERATURE_ORIGIN);
  const fuelData = useSimStore((s) => s.fuelData);
  const elevationData = useSimStore((s) => s.elevationData);
  const moistureData = useSimStore((s) => s.moistureData);
  const moistureLivePolicy = useSimStore((s) => s.moistureLivePolicy);
  const moistureSnapshots = useSimStore((s) => s.moistureSnapshots) ?? [];
  const engineStatus = useSimStore((s) => s.engineStatus ?? 'loading');
  const engineDetail = useSimStore((s) => s.engineDetail ?? 'Waiting for complete declared inputs…');
  const inputProfile = useSimStore((s) => s.inputProfile ?? 'live');
  const completeProfiles = useSimStore((s) => s.completeProfiles) ?? [];
  const captureStatus = useSimStore((s) => s.captureStatus ?? 'idle');
  const captureDetail = useSimStore((s) => s.captureDetail ?? '');
  const runManifest = useSimStore((s) => s.runManifest ?? null);
  const archiveStatus = useSimStore((s) => s.archiveStatus ?? 'idle');
  const archiveDetail = useSimStore((s) => s.archiveDetail ?? '');
  const spottingEnabled = useSimStore((s) => s.spottingEnabled ?? false);
  const spottingData = useSimStore((s) => s.spottingData ?? UNAVAILABLE_SPOTTING);
  const spottingTransportDisclosure = useSimStore((s) => s.spottingTransportDisclosure ?? 'RESEARCH-ONLY · SPHERICAL-PROXY');
  const spottingAlbiniApproximationDisclosure = useSimStore((s) => s.spottingAlbiniApproximationDisclosure ?? FBFM40_ALBINI_APPROXIMATION_DISCLOSURE);
  const emberEvents = useSimStore((s) => s.emberEvents ?? []);
  const setSpottingEnabled = useSimStore((s) => s.setSpottingEnabled ?? (() => undefined));
  const setSpreadScale = useSimStore((s) => s.setSpreadScale);
  const rerollSeed = useSimStore((s) => s.rerollSeed);
  const captureViewArea = useSimStore((s) => s.captureViewArea);
  const refreshMoistureSnapshots = useSimStore((s) => s.refreshMoistureSnapshots ?? (async () => undefined));
  const replayMoistureSnapshot = useSimStore((s) => s.replayMoistureSnapshot ?? (() => undefined));
  const deleteMoistureSnapshot = useSimStore((s) => s.deleteMoistureSnapshot ?? (async () => undefined));
  const setMoistureLivePolicy = useSimStore((s) => s.setMoistureLivePolicy);
  const refreshCompleteProfiles = useSimStore((s) => s.refreshCompleteProfiles ?? (async () => undefined));
  const saveCompleteOfflineProfile = useSimStore((s) => s.saveCompleteOfflineProfile ?? (async () => undefined));
  const retryLive = useSimStore((s) => s.retryLive ?? (() => undefined));
  const retryOfflineFallback = useSimStore((s) => s.retryOfflineFallback ?? (() => undefined));
  const cancelReplacement = useSimStore((s) => s.cancelReplacement ?? (() => undefined));
  const exportRunBundle = useSimStore((s) => s.exportRunBundle ?? (async () => null));
  const importRunBundle = useSimStore((s) => s.importRunBundle ?? (async () => undefined));
  const canInteract = engineStatus === 'ready';
  const replay = inputProfile === 'offline-fallback' || inputProfile === 'imported-replay';
  const canChangeMoisturePolicy = inputProfile === 'live' && engineStatus !== 'loading' && engineStatus !== 'superseded' && !moistureData?.replay;
  const canRecoverWithDegradedMoisture =
    moistureData?.mode === 'error' &&
    moistureData.gridMetAgeMs != null &&
    moistureData.gridMetAgeMs > 48 * 3_600_000 &&
    moistureData.gridMetAgeMs <= 72 * 3_600_000;
  const validTimes = runManifest ? Object.values(runManifest.inputs).flatMap((input) => input.validTimesMs) : [];
  const replayAgeHours = runManifest ? Math.max(0, (Date.now() - runManifest.capturedAtMs) / 3_600_000).toFixed(1) : null;
  const downloadPortableBundle = async () => {
    const bytes = await exportRunBundle();
    if (!bytes) return;
    const payload = Uint8Array.from(bytes).buffer;
    const href = URL.createObjectURL(new Blob([payload], { type: 'application/zip' }));
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = `${runManifest?.id ?? 'emberline-run'}.zip`;
    anchor.click();
    URL.revokeObjectURL(href);
  };
  const loadPortableBundle = async (file: File | undefined) => {
    if (file) await importRunBundle(await file.arrayBuffer());
  };

  return (
    <section className="panel">
      <header className="panel-head">
        <h2 className="panel-title">SIMULATION</h2>
        <span className="panel-sub">DETERMINISTIC CA</span>
      </header>
      {mode === 'ensemble' && (
        <div className="panel-note" role="status">
          <strong>ENSEMBLE MODE ACTIVE</strong> · this panel is read-only context · {ensembleIgnitionCount} ignition marker{ensembleIgnitionCount === 1 ? '' : 's'} placed · pickers and Run/Cancel live in the Ensemble bar
        </div>
      )}
      {mode === 'detections' && (
        <div className="panel-note" role="status">
          <strong>DETECTIONS MODE ACTIVE</strong> · this panel is read-only context · {detectionCandidateCount} candidate detection{detectionCandidateCount === 1 ? '' : 's'} pending review · rerolling the seed or capturing a new view area invalidates the candidate set · import, filters, and confirm live in the Detections bar
        </div>
      )}
      <div className="ctl-row" title={engineDetail}>
        <span className="ctl-label">INPUT GENERATION</span>
        <span className="ctl-value ctl-detail">{engineDetail}</span>
        <span className={`badge badge-${engineStatus}`}>{engineStatus.toUpperCase()}</span>
      </div>
      {replay && (
        <div className="panel-note" role="status">
          <strong>REPLAY — NOT CURRENT CONDITIONS</strong>
          {runManifest && <> · CAPTURED {new Date(runManifest.capturedAtMs).toISOString()} · AGE {replayAgeHours}H · VALID {validTimes.length ? validTimes.map((time) => new Date(time).toISOString()).join(', ') : 'NO PROVIDER VALID TIME'}</>}
        </div>
      )}
      {runManifest && (
        <>
          <div className="ctl-row" aria-label="Current run provenance">
            <span className="ctl-label">CURRENT PROVENANCE</span>
            <span className="ctl-value ctl-detail">
              {inputProfile.toUpperCase()} · SOURCE {runManifest.inputProfile.toUpperCase()} · {runManifest.fallbackDecision.toUpperCase()} · {Object.values(runManifest.providers).map((provider) => `${provider.role} ${provider.source.mode}`).join(' · ')}
            </span>
            <span className="badge badge-ready">VERIFIED</span>
          </div>
          <p className="panel-note">
            Methodology, disclosures, and data-source licensing: <a href={MODEL_CARD_URL} target="_blank" rel="noreferrer">MODEL CARD</a>.
          </p>
          <details className="manifest-inspector">
            <summary>INSPECT RUN MANIFEST</summary>
            <div className="ctl-row">
              <span className="ctl-value ctl-detail">{runManifest.id} · SCHEMA {runManifest.schemaVersion} · {runManifest.engine.name} {runManifest.engine.version} · MODEL {runManifest.engine.modelVersion}</span>
            </div>
            <div className="ctl-row">
              <span className="ctl-value ctl-detail">CAPTURE {new Date(runManifest.capturedAtMs).toISOString()} · POLICY {runManifest.sourcePolicy} · CRS {runManifest.configuration.crs} · {runManifest.configuration.cols}×{runManifest.configuration.rows} @ {runManifest.configuration.cellSizeM} M</span>
            </div>
            {Object.values(runManifest.providers).map((provider) => (
              <div className="ctl-row" key={provider.role}>
                <span className="ctl-label">{provider.role.toUpperCase()}</span>
                <span className="ctl-value ctl-detail">
                  {provider.providerId} · {provider.providerVersion} · {provider.source.mode.toUpperCase()} · RETRIEVED {new Date(provider.retrievedAtMs).toISOString()} · VALID {provider.validTimesMs.length ? provider.validTimesMs.map((time) => new Date(time).toISOString()).join(', ') : 'N/A'} · COVERAGE {provider.coverage.coveredCells}/{provider.coverage.totalCells} ({provider.coverage.percent}%) · {provider.resolution.x}×{provider.resolution.y} {provider.resolution.unit} · NODATA {provider.nodata.count} · {provider.source.urls.join(', ') || 'LOCAL INPUT'}
                </span>
              </div>
            ))}
            {runManifest.bundleArtifacts.map((artifact) => (
              <div className="ctl-row" key={artifact.path}>
                <span className="ctl-label">{artifact.role.toUpperCase()}</span>
                <span className="ctl-value ctl-detail">{artifact.path} · {artifact.contentType} · {artifact.byteLength} B · SHA-256 {artifact.sha256} · {artifact.sourceRelationship.providerId} / {artifact.sourceRelationship.sourceRole}</span>
              </div>
            ))}
          </details>
        </>
      )}
      <div className="ctl-row">
        <span className="ctl-label">PORTABLE RUN ZIP</span>
        <button type="button" className="mini-btn" disabled={!canInteract || archiveStatus === 'exporting'} onClick={() => void downloadPortableBundle()}>EXPORT ZIP</button>
        <label className="mini-btn">
          IMPORT ZIP
          <input aria-label="Import portable run ZIP" type="file" accept=".zip,application/zip" disabled={archiveStatus === 'importing'} hidden onChange={(event) => void loadPortableBundle(event.target.files?.[0])} />
        </label>
      </div>
      {archiveDetail && <p className="panel-note" data-status={archiveStatus}>{archiveDetail}</p>}
      {engineStatus === 'superseded' && <p className="panel-note">The prior run remains as non-interactive visual context while its replacement is prepared privately.</p>}
      {engineStatus === 'error' && (
        <div className="ctl-row">
          <span className="ctl-label">RECOVERY</span>
          <button type="button" className="mini-btn" onClick={retryLive}>RETRY LIVE</button>
          <button type="button" className="mini-btn" onClick={cancelReplacement}>CANCEL</button>
        </div>
      )}
      <div className="ctl-row">
        <span className="ctl-label">AREA</span>
        <span className="ctl-value">
          {gridInfo.cols} × {gridInfo.rows} · {Math.round(gridInfo.cellSizeM)} M/CELL
        </span>
        <button type="button" className="mini-btn" disabled={!canInteract} onClick={captureViewArea} title="Prepare a replacement grid over the current map view">
          CAPTURE VIEW
        </button>
      </div>

      <div className="ctl-row">
        <span className="ctl-label">SEED</span>
        <span className="ctl-value">{gridInfo.seed}</span>
        <button type="button" className="mini-btn" disabled={!canInteract} onClick={rerollSeed} title="Prepare complete inputs with a new simulation seed">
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
        <button type="button" role="radio" aria-checked={moistureLivePolicy === 'verified'} className="mini-btn" disabled={!canChangeMoisturePolicy} onClick={() => setMoistureLivePolicy('verified')}>VERIFIED ≤48H</button>
        <button type="button" role="radio" aria-checked={moistureLivePolicy === 'degraded'} className="mini-btn" disabled={!canChangeMoisturePolicy} onClick={() => setMoistureLivePolicy('degraded')}>DEGRADED ≤72H</button>
      </div>
      {canRecoverWithDegradedMoisture && moistureLivePolicy === 'verified' && (
        <p className="panel-note" role="alert">
          GRIDMET IS {(moistureData.gridMetAgeMs! / 3_600_000).toFixed(1)}H OLD — OUTSIDE VERIFIED ≤48H BUT WITHIN DEGRADED ≤72H. SELECT DEGRADED ≤72H TO RETRY AND UNBLOCK THE SIMULATION. NOT FOR OPERATIONAL DECISIONS.
        </p>
      )}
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
          <input type="checkbox" checked={spottingEnabled} disabled={!canInteract || spottingData.mode !== 'ready'} onChange={(event) => setSpottingEnabled(event.target.checked)} />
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
        <span className="ctl-label">COMPLETE OFFLINE PROFILE</span>
        <button type="button" className="mini-btn" disabled={!canInteract || inputProfile !== 'live' || captureStatus === 'saving'} onClick={() => void saveCompleteOfflineProfile()}>SAVE COMPLETE PROFILE</button>
        <button type="button" className="mini-btn" onClick={() => void refreshCompleteProfiles()}>REFRESH LOCAL</button>
      </div>
      {captureDetail && <p className="panel-note" data-status={captureStatus}>{captureDetail}</p>}
      {completeProfiles.map((profile) => {
        const ageHours = ((Date.now() - profile.capturedAtMs) / 3_600_000).toFixed(1);
        const capturedInputs = Object.entries(profile.inputs).map(([name, input]) => `${name}: ${input.id} (${input.mode})`).join(' · ');
        const validTimes = Object.values(profile.inputs).flatMap((input) => input.validTimesMs).sort((a, b) => a - b);
        return (
          <div className="ctl-row" key={profile.id}>
            <span className="ctl-value ctl-detail">
              REPLAY OF {new Date(profile.capturedAtMs).toISOString()} · {ageHours}H old · {capturedInputs} · VALID TIMES: {validTimes.length === 0 ? 'NONE' : validTimes.map((time) => new Date(time).toISOString()).join(', ')} · {profile.id}
            </span>
            {engineStatus === 'error' && <button type="button" className="mini-btn" onClick={() => retryOfflineFallback(profile.id)}>RETRY OFFLINE</button>}
          </div>
        );
      })}
      <p className="panel-note">Offline fallback replays only a deliberately saved complete live profile with matching area, grid, seed, configuration, and every verified artifact hash. It is not a claim about current conditions.</p>
      <div className="ctl-row">
        <span className="ctl-label">MOISTURE-INPUT REPLAY</span>
        <button type="button" className="mini-btn" onClick={() => void refreshMoistureSnapshots?.()}>REFRESH LOCAL</button>
      </div>
      {moistureSnapshots.map((snapshot) => (
        <div className="ctl-row" key={snapshot.id}>
          <span className="ctl-value ctl-detail">{new Date(snapshot.requestedTimeMs).toISOString()} · {snapshot.geometry.bbox.west.toFixed(2)},{snapshot.geometry.bbox.south.toFixed(2)}–{snapshot.geometry.bbox.east.toFixed(2)},{snapshot.geometry.bbox.north.toFixed(2)} · retained source bytes only · {snapshot.id}</span>
          <button type="button" className="mini-btn" disabled={!canInteract} onClick={() => replayMoistureSnapshot(snapshot.id)}>REPLAY</button>
          <button type="button" className="mini-btn" onClick={() => void deleteMoistureSnapshot?.(snapshot.id)}>DELETE</button>
        </div>
      ))}
      <p className="panel-note">A moisture cache is not a runnable simulation profile. It cannot substitute fuels, elevation, weather, EVT eligibility, configuration, or a complete manifest.</p>


      <Slider
        label="ROS SCALE"
        value={spreadScale}
        min={0.25}
        max={3}
        step={0.05}
        display={`×${spreadScale.toFixed(2)}`}
        badge={{ text: originBadgeText(spreadScaleOrigin), className: originBadgeClass(spreadScaleOrigin), title: originBadgeTooltip(spreadScaleOrigin) }}
        onChange={setSpreadScale}
      />

      <p className="panel-note">
        Spread is calibrated to Scott &amp; Burgan reference rates of spread; the scale multiplies
        every effective ROS. Same seed + area + inputs → identical outcome.
      </p>
    </section>
  );
}
