import { DocumentError } from "./core.mjs";

const cancelled = (signal) => {
  if (signal?.aborted) throw new DocumentError("cancelled", "The request was cancelled");
};
const imageId = (element) => (element?.type === "image" && typeof element.id === "string" ? element.id : null);
const available = (element, files) => typeof element.fileId === "string" && Object.hasOwn(files, element.fileId);
const pendingError = () => new DocumentError("image-pending", "The placed image is still loading");

export function createImageGesture({
  nextFrame = () => new Promise((resolve) => setTimeout(resolve, 16)),
  timeoutMs = 3000,
  captureUpdate = "NEVER",
} = {}) {
  const known = new Set();
  const retired = new Set();
  const duration = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(timeoutMs, 3000)) : 3000;
  function observe(elements, appState, files) {
    const preview = appState.pendingImageElementId;
    for (const id of [preview, imageId(appState.newElement)]) {
      if (typeof id === "string" && !retired.has(id)) known.add(id);
    }
    const present = new Set(elements.map((element) => element.id));
    for (const id of known) {
      if (!present.has(id) && id !== preview && id !== imageId(appState.newElement)) known.delete(id);
    }
    return elements.filter((element) => {
      if (element.type !== "image") return true;
      if (element.isDeleted) {
        known.delete(element.id);
        return true;
      }
      if (retired.has(element.id) || element.id === preview) return false;
      if (known.has(element.id) && !available(element, files)) return false;
      if (available(element, files)) known.delete(element.id);
      return true;
    });
  }
  function cancel(api) {
    const appState = api.getAppState();
    const id = appState.pendingImageElementId;
    if (typeof id !== "string") return false;
    retired.add(id);
    known.delete(id);
    api.updateScene({
      elements: api.getSceneElements().filter((element) => element.type !== "image" || element.id !== id),
      appState: {
        pendingImageElementId: null,
        ...(imageId(appState.newElement) === id ? { newElement: null } : {}),
      },
      captureUpdate,
    });
    api.setActiveTool({ type: "selection" });
    return true;
  }
  function waitFrame(deadline, signal) {
    cancelled(signal);
    const remaining = deadline - Date.now();
    if (remaining <= 0) return Promise.reject(pendingError());
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve();
      };
      const abort = () => finish(new DocumentError("cancelled", "The request was cancelled"));
      const timer = setTimeout(() => finish(pendingError()), remaining);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        abort();
        return;
      }
      try {
        Promise.resolve(nextFrame()).then(() => finish(), finish);
      } catch (error) {
        finish(error);
      }
    });
  }
  async function finish(api, { signal } = {}) {
    cancelled(signal);
    const deadline = Date.now() + duration;
    cancel(api);
    for (;;) {
      cancelled(signal);
      const appState = api.getAppState();
      const files = api.getFiles();
      const elements = api.getSceneElements();
      const committable = observe(elements, appState, files);
      const loading = elements.some(
        (element) =>
          element.type === "image" &&
          known.has(element.id) &&
          !retired.has(element.id) &&
          element.id !== appState.pendingImageElementId &&
          !available(element, files),
      );
      if (!loading) return { elements: committable, appState, files };
      await waitFrame(deadline, signal);
    }
  }
  return {
    observe,
    finish,
    cancel,
    reset() {
      known.clear();
      retired.clear();
    },
  };
}
