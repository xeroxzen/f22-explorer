import { createVlmSession, type VlmSolveInput } from './vlmSolver.js';

type WorkerRequest =
  | { readonly type: 'init'; readonly nWingSpan?: number; readonly nWingChord?: number }
  | { readonly type: 'solve'; readonly id: number; readonly input: VlmSolveInput };

// Note: Mach (Prandtl-Glauert coefficient scaling only), AoA, sideslip, Polhamus toggle,
// and control-surface deflections never trigger LU refactorization — only `init` with
// changed mesh geometry does.
const session = createVlmSession();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    const info = session.configureGeometry(msg.nWingSpan, msg.nWingChord);
    self.postMessage({
      type: 'ready',
      panelCount: info.panelCount,
      factorTimeMs: info.factorTimeMs,
    });
    return;
  }
  if (msg.type === 'solve') {
    const result = session.solve(msg.input);
    self.postMessage({ type: 'result', id: msg.id, result });
  }
};
