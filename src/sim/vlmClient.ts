import {
  buildF22VlmMesh,
  createVlmSession,
  type VlmMesh,
  type VlmSession,
  type VlmSolveInput,
  type VlmSolveResult,
} from './vlmSolver.js';

let cachedMesh: VlmMesh | null = null;
let syncSession: VlmSession | null = null;
let worker: Worker | null = null;
let workerFailed = false;
let reqSeq = 0;
let pendingCallback: ((res: VlmSolveResult) => void) | null = null;
let latestReqId = 0;
let factoringInProgress = false;
const factoringListeners = new Set<(factoring: boolean) => void>();

function setFactoring(next: boolean): void {
  if (factoringInProgress === next) return;
  factoringInProgress = next;
  for (const listener of factoringListeners) {
    listener(next);
  }
}

export function subscribeVlmFactoring(listener: (factoring: boolean) => void): () => void {
  factoringListeners.add(listener);
  listener(factoringInProgress);
  return () => {
    factoringListeners.delete(listener);
  };
}

export function getF22VlmMesh(): VlmMesh {
  if (!cachedMesh) {
    cachedMesh = buildF22VlmMesh();
  }
  return cachedMesh;
}

function ensureWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./vlmWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<{ type: string; id?: number; result?: VlmSolveResult }>) => {
        if (e.data.type === 'ready') {
          setFactoring(false);
          return;
        }
        if (e.data.type === 'result' && e.data.id === latestReqId && e.data.result) {
          setFactoring(false);
          pendingCallback?.(e.data.result);
        }
      };
      worker.onerror = () => {
        workerFailed = true;
        setFactoring(false);
        worker?.terminate();
        worker = null;
      };
      setFactoring(true);
      worker.postMessage({ type: 'init' });
    } catch {
      workerFailed = true;
      setFactoring(false);
      worker = null;
    }
  }
  return worker;
}

/**
 * Re-initialize VLM mesh geometry (triggers LU refactorization and sets factoring indicator).
 * Note: Mach, AoA, sideslip, Polhamus, and control deflections do NOT call this — they reuse LU.
 */
export function reconfigureVlmGeometry(nWingSpan?: number, nWingChord?: number): void {
  cachedMesh = buildF22VlmMesh(nWingSpan, nWingChord);
  const w = ensureWorker();
  if (w) {
    setFactoring(true);
    w.postMessage({ type: 'init', nWingSpan, nWingChord });
    return;
  }
  if (!syncSession) syncSession = createVlmSession();
  setFactoring(true);
  syncSession.configureGeometry(nWingSpan, nWingChord);
  setFactoring(false);
}

/**
 * Solve the VLM right-hand side off the main thread in a Web Worker (with automatic
 * synchronous fallback if Worker is unavailable). Latest-request-wins coalescing
 * keeps slider dragging smooth at 60 FPS.
 */
export function requestVlmSolve(
  input: VlmSolveInput,
  onResult: (result: VlmSolveResult) => void
): void {
  const w = ensureWorker();
  const id = ++reqSeq;
  latestReqId = id;
  pendingCallback = onResult;

  if (w) {
    w.postMessage({ type: 'solve', id, input });
    return;
  }

  // Fallback synchronous solve (LU factored once per geometry)
  if (!syncSession) {
    syncSession = createVlmSession();
    setFactoring(true);
    syncSession.configureGeometry();
    setFactoring(false);
  }
  onResult(syncSession.solve(input));
}
