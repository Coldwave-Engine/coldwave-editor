import { DocumentError } from "./core.mjs";
import { settleGesture } from "./settle-gesture.mjs";

export function loadPreviewImage(src, { signal, createImage = () => new Image() } = {}) {
  return new Promise((resolve, reject) => {
    const image = createImage();
    let finished = false;
    const finish = (error) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener("abort", abort);
      if (error) {
        image.removeAttribute("src");
        reject(error);
      } else resolve();
    };
    const abort = () => finish(new DocumentError("cancelled", "The request was cancelled"));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) {
      abort();
      return;
    }
    image.src = src;
    image.decode().then(() => finish(), finish);
  });
}

export async function prepareFullScenePreview({
  proposal,
  exportScene,
  current,
  signal,
  onProgress,
  yieldFrame = settleGesture,
  createImage = (data) => URL.createObjectURL(new Blob([data], { type: "image/svg+xml" })),
  revokeImage = (url) => URL.revokeObjectURL(url),
  readyImage = loadPreviewImage,
}) {
  const check = () => {
    if (signal?.aborted) throw new DocumentError("cancelled", "The request was cancelled");
    const state = current();
    if (
      state.target !== proposal.documentId ||
      state.generation !== proposal.base.generation ||
      state.version !== proposal.base.version
    )
      throw new DocumentError("stale", "The document changed");
    if (state.pending || state.conflict || state.blocked)
      throw new DocumentError("busy", "Finish the current edit before reviewing a proposal");
  };
  const images = [];
  const dispose = () => {
    for (const image of images.splice(0)) revokeImage(image);
  };
  try {
    check();
    for (const scene of [proposal.before, proposal.after]) {
      await yieldFrame({ signal });
      check();
      const image = await exportScene(scene, "svg", undefined, {}, {}, { signal, check, compactPreview: true });
      check();
      images.push(createImage(image.data));
      await readyImage(images.at(-1), { signal });
      check();
      onProgress?.(images.length);
    }
    return { images: [...images], dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
