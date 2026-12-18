import { DocumentError } from "./core.mjs";

/** Wait for the engine's registered local faces before the first text measurement. */
export function waitForDrawingFonts(fonts, { signal, timeoutMs = 3000, pollMs = 16 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let deadline;
    let poll;
    const finish = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearTimeout(poll);
      signal?.removeEventListener("abort", abort);
      if (reason) reject(reason);
      else resolve();
    };
    const abort = () => finish(new DocumentError("cancelled", "Drawing font loading was cancelled"));
    const unavailable = () => new DocumentError("font-unavailable", "The local drawing font did not finish loading");
    const failed = () => new DocumentError("font-load-failed", "The local drawing font failed to load");
    const load = () => {
      try {
        const faces = [...fonts].filter((face) => face.family.replace(/^["']|["']$/g, "") === "Nunito");
        if (!faces.length) {
          poll = setTimeout(load, pollMs);
          return;
        }
        Promise.all(faces.map((face) => face.load())).then(
          () => finish(),
          () => finish(failed()),
        );
      } catch {
        finish(failed());
      }
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) {
      abort();
      return;
    }
    deadline = setTimeout(() => finish(unavailable()), timeoutMs);
    load();
  });
}
