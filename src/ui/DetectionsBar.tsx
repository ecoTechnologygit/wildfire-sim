import { useSimStore } from '../state/store';
import type { FirmsConfidence } from '../engine/data/firmsDetections';

const CONFIDENCE_LABEL: Record<FirmsConfidence, string> = { low: 'LOW', nominal: 'NOM', high: 'HIGH' };

function toDatetimeLocalValue(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}

function fromDatetimeLocalValue(value: string): number | null {
  const ms = Date.parse(`${value}Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function DetectionsBar() {
  const filters = useSimStore((s) => s.detectionFilters);
  const candidates = useSimStore((s) => s.detectionCandidates);
  const rejectedRows = useSimStore((s) => s.detectionRejectedRows);
  const malformedCount = useSimStore((s) => s.detectionMalformedCount);
  const excludedCutoffCount = useSimStore((s) => s.detectionExcludedCutoffCount);
  const excludedLowConfidenceCount = useSimStore((s) => s.detectionExcludedLowConfidenceCount);
  const excludedOobCount = useSimStore((s) => s.detectionExcludedOobCount);
  const status = useSimStore((s) => s.detectionStatus);
  const error = useSimStore((s) => s.detectionError);
  const importDetectionsCsv = useSimStore((s) => s.importDetectionsCsv);
  const setDetectionCutoffMs = useSimStore((s) => s.setDetectionCutoffMs);
  const setDetectionIncludeLowConfidence = useSimStore((s) => s.setDetectionIncludeLowConfidence);
  const toggleDetectionCandidate = useSimStore((s) => s.toggleDetectionCandidate);
  const confirmDetections = useSimStore((s) => s.confirmDetections);
  const exitDetectionsMode = useSimStore((s) => s.exitDetectionsMode);

  const rejected = new Set(rejectedRows);
  const acceptedCount = candidates.filter((c) => !rejected.has(c.rowIndex)).length;
  const imported = status === 'ready';
  const busy = status === 'parsing';

  const loadCsv = async (file: File | undefined) => {
    if (file) await importDetectionsCsv(await file.arrayBuffer());
  };

  return (
    <>
      {imported && candidates.length > 0 && (
        <div className="db-candidates" aria-label="Detection candidates">
          {candidates.map((c) => {
            const isRejected = rejected.has(c.rowIndex);
            return (
              <div key={c.rowIndex} className={`db-row${isRejected ? ' is-rejected' : ''}`}>
                <span className="db-row-confidence" data-confidence={c.confidence}>{CONFIDENCE_LABEL[c.confidence]}</span>
                <span className="db-row-coords">{c.lat.toFixed(4)}, {c.lng.toFixed(4)}</span>
                <span className="db-row-time">{new Date(c.acqMs).toISOString().slice(0, 16).replace('T', ' ')}Z</span>
                <span className="db-row-sat">{c.satellite}</span>
                <button
                  type="button"
                  className="db-row-toggle"
                  onClick={() => toggleDetectionCandidate(c.rowIndex)}
                  aria-pressed={!isRejected}
                >
                  {isRejected ? 'REJECTED' : 'ACCEPTED'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="playbar detectionsbar">
        <div className="eb-group">
          <label className="db-file-label">
            {busy ? 'PARSING…' : 'IMPORT CSV'}
            <input
              aria-label="Import FIRMS active-fire CSV"
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              hidden
              onChange={(event) => void loadCsv(event.target.files?.[0])}
            />
          </label>
        </div>

        {imported && (
          <>
            <div className="eb-group">
              <span className="ctl-label">CUTOFF (UTC)</span>
              <input
                aria-label="Detection cutoff time (UTC, inclusive)"
                type="datetime-local"
                value={toDatetimeLocalValue(filters.cutoffMs)}
                onChange={(event) => {
                  const ms = fromDatetimeLocalValue(event.target.value);
                  if (ms !== null) setDetectionCutoffMs(ms);
                }}
              />
            </div>

            <div className="eb-group">
              <label className="db-checkbox">
                <input
                  type="checkbox"
                  checked={filters.includeLowConfidence}
                  onChange={(event) => setDetectionIncludeLowConfidence(event.target.checked)}
                />
                INCLUDE LOW CONFIDENCE
              </label>
            </div>

            <div className="eb-progress" aria-label="Detection import summary">
              {acceptedCount}/{candidates.length} ACCEPTED
              {malformedCount > 0 && ` · ${malformedCount} MALFORMED`}
              {excludedCutoffCount > 0 && ` · ${excludedCutoffCount} PAST CUTOFF`}
              {excludedLowConfidenceCount > 0 && ` · ${excludedLowConfidenceCount} LOW CONF`}
              {excludedOobCount > 0 && ` · ${excludedOobCount} OUT-OF-BOUNDS`}
            </div>

            <button type="button" className="pb-btn eb-cancel" onClick={() => void confirmDetections()} aria-label="Confirm detections">
              CONFIRM
            </button>
          </>
        )}

        {error && <div className="eb-error" role="alert">{error}</div>}

        <button type="button" className="pb-btn eb-exit" aria-label="Exit Detections mode" title="Exit Detections mode" onClick={exitDetectionsMode}>
          EXIT
        </button>
      </div>
    </>
  );
}
