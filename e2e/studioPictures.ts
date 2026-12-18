/** Runs in the page. The text editor's cursor buffers are img elements, but never pictures. */
export async function waitingPictures(root: HTMLElement): Promise<string[]> {
  const shown = [...root.querySelectorAll("img")].filter(
    (img) =>
      img.getClientRects().length > 0 && !img.matches('.cm-widgetBuffer[aria-hidden="true"]:not([src]):not([srcset])'),
  );
  const waiting = shown.filter((img) => !img.complete || img.naturalWidth === 0);
  if (waiting.length === 0) await Promise.all(shown.map((img) => img.decode().catch(() => undefined)));
  return waiting.map((img) => (img.currentSrc || img.getAttribute("src") || "(no src)").slice(0, 80));
}
