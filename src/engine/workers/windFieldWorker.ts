import { buildWindFieldSeries, type WindBoundaryFrame, type WindFieldMesh, type WindFieldSeries, type WindSolveOptions } from '../data/windField';

export interface WindWorkerSolveMessage { readonly type: 'solve'; readonly requestId: number; readonly frames: readonly WindBoundaryFrame[]; readonly mesh: WindFieldMesh; readonly options?: WindSolveOptions; }
export interface WindWorkerSolvedMessage { readonly type: 'solved'; readonly requestId: number; readonly series: WindFieldSeries; readonly elapsedMs?: number; readonly peakMemoryBytes?: number; }
export interface WindWorkerErrorMessage { readonly type: 'error'; readonly requestId: number; readonly error: string; }
export type WindWorkerMessage = WindWorkerSolveMessage;
export interface WindWorkerResourceBudget { readonly maxCells: number; readonly maxLevels: number; readonly maxMemoryBytes: number; }
export interface WindWorkerPreparationOptions extends WindSolveOptions { readonly budget?: Partial<WindWorkerResourceBudget>; readonly forceInline?: boolean; }
export interface WindWorkerPreparationResult { readonly series: WindFieldSeries; readonly elapsedMs: number; readonly peakMemoryBytes: number; readonly usedDedicatedWorker: boolean; readonly traversal: 'frame-major-row-major-level-major'; }

const DEFAULT_BUDGET: WindWorkerResourceBudget = Object.freeze({ maxCells: 128 * 128, maxLevels: 25, maxMemoryBytes: 256 * 1024 * 1024 });
function validateBudget(mesh: WindFieldMesh, frames: readonly WindBoundaryFrame[], options: WindWorkerPreparationOptions): WindWorkerResourceBudget {
  const budget = { ...DEFAULT_BUDGET, ...(options.budget ?? {}) };
  if (!Number.isSafeInteger(budget.maxCells) || !Number.isSafeInteger(budget.maxLevels) || !(budget.maxMemoryBytes > 0)) throw new Error('wind worker resource budget is invalid');
  if (mesh.rows * mesh.cols > budget.maxCells || mesh.levels > budget.maxLevels) throw new Error(`wind worker resource limit exceeded (${mesh.rows}x${mesh.cols}x${mesh.levels})`);
  if (frames.length < 1 || frames.length > 25) throw new Error('wind worker horizon must contain one to 25 frames');
  return budget;
}

/** Shared handler is exported for deterministic worker scheduling tests. */
export function handleWindWorkerMessage(message: WindWorkerMessage): WindWorkerSolvedMessage | WindWorkerErrorMessage {
  if (message.type !== 'solve' || !Number.isSafeInteger(message.requestId) || message.requestId < 0) return { type: 'error', requestId: message.requestId ?? -1, error: 'invalid worker request' };
  const started = performance.now();
  try { const series = buildWindFieldSeries(message.frames, message.mesh, message.options); return { type: 'solved', requestId: message.requestId, series, elapsedMs: performance.now() - started, peakMemoryBytes: series.diagnostics.reduce((max, diagnostic) => Math.max(max, diagnostic.memoryBytes), 0) }; } catch (error) { return { type: 'error', requestId: message.requestId, error: error instanceof Error ? error.message : String(error) }; }
}

const workerScope = globalThis as unknown as { onmessage?: (event: MessageEvent<WindWorkerMessage>) => void; postMessage?: (message: WindWorkerSolvedMessage | WindWorkerErrorMessage, transfer?: Transferable[]) => void };
if (typeof workerScope.postMessage === 'function') workerScope.onmessage = (event) => { const result = handleWindWorkerMessage(event.data); if (result.type === 'solved') { const transfer: Transferable[] = []; for (const frame of result.series.frames) { transfer.push(frame.eastMps.buffer, frame.northMps.buffer, frame.verticalMps.buffer); } workerScope.postMessage?.(result, transfer); } else workerScope.postMessage?.(result); };

/**
 * Route preparation through a dedicated module Worker in a browser. The inline
 * path is intentionally only a deterministic test/worker-unavailable boundary;
 * both paths use the identical handler and resource checks.
 */
export async function prepareWindFieldInWorker(frames: readonly WindBoundaryFrame[], mesh: WindFieldMesh, options: WindWorkerPreparationOptions = {}): Promise<WindWorkerPreparationResult> {
  const budget = validateBudget(mesh, frames, options); const started = performance.now(); const requestId = 1; const message: WindWorkerSolveMessage = { type: 'solve', requestId, frames, mesh, options: { ...options, maxMemoryBytes: Math.min(options.maxMemoryBytes ?? budget.maxMemoryBytes, budget.maxMemoryBytes) } };
  if (options.forceInline || typeof Worker === 'undefined') { const response = handleWindWorkerMessage(message); if (response.type === 'error') throw new Error(response.error); if ((response.peakMemoryBytes ?? 0) > budget.maxMemoryBytes) throw new Error('wind worker peak-memory budget exceeded'); return { series: response.series, elapsedMs: response.elapsedMs ?? performance.now() - started, peakMemoryBytes: response.peakMemoryBytes ?? 0, usedDedicatedWorker: false, traversal: 'frame-major-row-major-level-major' }; }
  const { promise, resolve, reject } = Promise.withResolvers<WindWorkerPreparationResult>(); const worker = new Worker(new URL('./windFieldWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<WindWorkerSolvedMessage | WindWorkerErrorMessage>) => { const response = event.data; if (response.type === 'error') reject(new Error(response.error)); else if (response.requestId === requestId) { const peak = response.peakMemoryBytes ?? 0; if (peak > budget.maxMemoryBytes) reject(new Error('wind worker peak-memory budget exceeded')); else resolve({ series: response.series, elapsedMs: response.elapsedMs ?? performance.now() - started, peakMemoryBytes: peak, usedDedicatedWorker: true, traversal: 'frame-major-row-major-level-major' }); } worker.terminate(); };
  worker.onerror = (event) => { reject(new Error(event.message || 'wind worker failed')); worker.terminate(); }; worker.postMessage(message); return promise;
}
