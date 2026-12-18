import { DocumentError } from "./core.mjs";

export function settleGesture({
  signal,
  requestFrame = (callback) => globalThis.requestAnimationFrame(callback),
  cancelFrame = (handle) => globalThis.cancelAnimationFrame(handle),
  timeoutMs = 50,
} = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DocumentError("cancelled", "The request was cancelled"));
      return;
    }
    const handles = new Set();
    let settled = false;
    const duration = Number.isFinite(timeoutMs) ? Math.max(0, Math.min(timeoutMs, 50)) : 50;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const handle of handles) cancelFrame(handle);
      handles.clear();
      signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => finish(new DocumentError("cancelled", "The request was cancelled"));
    const timer = setTimeout(() => finish(), duration);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) {
      abort();
      return;
    }
    const schedule = (callback) => {
      const handle = requestFrame(callback);
      if (settled) cancelFrame(handle);
      else handles.add(handle);
    };
    try {
      schedule(() => {
        if (settled) return;
        try {
          schedule(() => finish());
        } catch (error) {
          finish(error);
        }
      });
    } catch (error) {
      finish(error);
    }
  });
}
