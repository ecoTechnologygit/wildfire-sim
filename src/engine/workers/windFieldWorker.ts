import { buildWindFieldSeries, type WindBoundaryFrame, type WindFieldMesh, type WindFieldSeries, type WindSolveOptions } from '../data/windField';

export interface WindWorkerSolveMessage { readonly type: 'solve'; readonly requestId: number; readonly frames: readonly WindBoundaryFrame[]; readonly mesh: WindFieldMesh; readonly options?: WindSolveOptions; }
export interface WindWorkerSolvedMessage { readonly type: 'solved'; readonly requestId: number; readonly series: WindFieldSeries; }
export interface WindWorkerErrorMessage { readonly type: 'error'; readonly requestId: number; readonly error: string; }
export type WindWorkerMessage = WindWorkerSolveMessage;

/** Shared handler is exported for deterministic worker-scheduling tests. */
export function handleWindWorkerMessage(message: WindWorkerMessage): WindWorkerSolvedMessage | WindWorkerErrorMessage {
  if (message.type !== 'solve' || !Number.isSafeInteger(message.requestId) || message.requestId < 0) return { type: 'error', requestId: message.requestId ?? -1, error: 'invalid worker request' };
  try { return { type: 'solved', requestId: message.requestId, series: buildWindFieldSeries(message.frames, message.mesh, message.options) }; } catch (error) { return { type: 'error', requestId: message.requestId, error: error instanceof Error ? error.message : String(error) }; }
}

const workerScope = globalThis as unknown as { onmessage?: (event: MessageEvent<WindWorkerMessage>) => void; postMessage?: (message: WindWorkerSolvedMessage | WindWorkerErrorMessage, transfer?: Transferable[]) => void };
if (typeof workerScope.postMessage === 'function') workerScope.onmessage = (event) => {
  const result = handleWindWorkerMessage(event.data);
  if (result.type === 'solved') {
    const transfer: Transferable[] = []; for (const frame of result.series.frames) { transfer.push(frame.eastMps.buffer, frame.northMps.buffer); }
    workerScope.postMessage?.(result, transfer);
  } else workerScope.postMessage?.(result);
};
