import { runEnsembleMember } from '../ensemble/member';
import type { EnsembleMemberResult, EnsembleScenario, EnsembleSnapshot } from '../ensemble/types';

export interface EnsembleWorkerInitMessage { readonly type: 'init'; readonly snapshot: EnsembleSnapshot; readonly scenario: EnsembleScenario; }
export interface EnsembleWorkerRunMessage { readonly type: 'run'; readonly requestId: number; readonly memberSeed: number; }
export type EnsembleWorkerInboundMessage = EnsembleWorkerInitMessage | EnsembleWorkerRunMessage;
export interface EnsembleWorkerResultMessage { readonly type: 'result'; readonly requestId: number; readonly memberSeed: number; readonly arrivalTicks: Uint16Array; }
export interface EnsembleWorkerErrorMessage { readonly type: 'error'; readonly requestId: number; readonly error: string; }
export type EnsembleWorkerOutboundMessage = EnsembleWorkerResultMessage | EnsembleWorkerErrorMessage;

export interface EnsembleWorkerContext { readonly snapshot: EnsembleSnapshot; readonly scenario: EnsembleScenario; }

/** Shared handler is exported for deterministic worker scheduling tests (mirrors `windFieldWorker.ts`). */
export async function handleEnsembleWorkerMessage(context: EnsembleWorkerContext, message: EnsembleWorkerRunMessage): Promise<EnsembleWorkerResultMessage | EnsembleWorkerErrorMessage> {
  if (message.type !== 'run' || !Number.isSafeInteger(message.requestId) || message.requestId < 0) return { type: 'error', requestId: message.requestId ?? -1, error: 'invalid worker request' };
  try {
    const result = await runEnsembleMember(context.snapshot, context.scenario, message.memberSeed);
    return { type: 'result', requestId: message.requestId, memberSeed: result.memberSeed, arrivalTicks: result.arrivalTicks };
  } catch (error) {
    return { type: 'error', requestId: message.requestId, error: error instanceof Error ? error.message : String(error) };
  }
}

let workerContext: EnsembleWorkerContext | null = null;
const workerScope = globalThis as unknown as {
  onmessage?: (event: MessageEvent<EnsembleWorkerInboundMessage>) => void;
  postMessage?: (message: EnsembleWorkerOutboundMessage, transfer?: Transferable[]) => void;
};
if (typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event) => {
    const message = event.data;
    if (message.type === 'init') {
      workerContext = { snapshot: message.snapshot, scenario: message.scenario };
      return;
    }
    if (!workerContext) {
      workerScope.postMessage?.({ type: 'error', requestId: message.requestId, error: 'ensemble worker received a run request before init' });
      return;
    }
    void handleEnsembleWorkerMessage(workerContext, message).then((result) => {
      if (result.type === 'result') workerScope.postMessage?.(result, [result.arrivalTicks.buffer]);
      else workerScope.postMessage?.(result);
    });
  };
}

export interface RunEnsembleMembersOptions {
  readonly concurrency?: number;
  readonly forceInline?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (completed: number, total: number) => void;
}

/**
 * Dispatches N deterministic members across a worker pool (or inline for
 * tests/SSR/worker-unavailable environments — both paths run the identical
 * handler). Results land in a fixed member-index-ordered array, so
 * aggregation is independent of dispatch/completion order and worker count.
 */
export async function runEnsembleMembers(
  snapshot: EnsembleSnapshot,
  scenario: EnsembleScenario,
  memberSeeds: readonly number[],
  options: RunEnsembleMembersOptions = {},
): Promise<EnsembleMemberResult[]> {
  const total = memberSeeds.length;
  if (options.signal?.aborted) throw new Error('ensemble run cancelled');
  const results: EnsembleMemberResult[] = new Array(total);

  if (options.forceInline || typeof Worker === 'undefined') {
    const context: EnsembleWorkerContext = { snapshot, scenario };
    for (let i = 0; i < total; i++) {
      if (options.signal?.aborted) throw new Error('ensemble run cancelled');
      const response = await handleEnsembleWorkerMessage(context, { type: 'run', requestId: i, memberSeed: memberSeeds[i]! });
      if (response.type === 'error') throw new Error(response.error);
      results[i] = { memberSeed: response.memberSeed, arrivalTicks: response.arrivalTicks };
      options.onProgress?.(i + 1, total);
    }
    return results;
  }

  const hardwareConcurrency = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? hardwareConcurrency ?? 4, total));
  const workers = Array.from({ length: concurrency }, () => new Worker(new URL('./ensembleWorker.ts', import.meta.url), { type: 'module' }));
  let next = 0;
  let completed = 0;
  let cancelledError: Error | null = null;
  const onAbort = () => {
    cancelledError = new Error('ensemble run cancelled');
    for (const worker of workers) worker.terminate();
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (const worker of workers) worker.postMessage({ type: 'init', snapshot, scenario } satisfies EnsembleWorkerInitMessage);
    await Promise.all(workers.map((worker) => new Promise<void>((resolve, reject) => {
      const dispatchNext = () => {
        if (cancelledError) { resolve(); return; }
        if (next >= total) { resolve(); return; }
        const requestId = next++;
        worker.onmessage = (event: MessageEvent<EnsembleWorkerOutboundMessage>) => {
          const response = event.data;
          if (response.type === 'error') { reject(new Error(response.error)); return; }
          results[requestId] = { memberSeed: response.memberSeed, arrivalTicks: response.arrivalTicks };
          completed++;
          options.onProgress?.(completed, total);
          dispatchNext();
        };
        worker.onerror = (event) => reject(new Error(event.message || 'ensemble worker failed'));
        worker.postMessage({ type: 'run', requestId, memberSeed: memberSeeds[requestId]! } satisfies EnsembleWorkerRunMessage);
      };
      dispatchNext();
    })));
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    for (const worker of workers) worker.terminate();
  }
  if (cancelledError) throw cancelledError;
  return results;
}
