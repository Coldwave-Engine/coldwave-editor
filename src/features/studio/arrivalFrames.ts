import styles from "./Arrival.module.css";

/** A game can appear in both the hero and a scrubbed card, with different recorded frames. */
export function hidePictureCopies(picture: HTMLElement, scope: ParentNode): () => void {
  const game = picture.dataset.gamePicture;
  const wells = game
    ? [...scope.querySelectorAll<HTMLElement>("[data-game-picture]")].filter(
        (well) => well.dataset.gamePicture === game,
      )
    : [picture];
  const hidden = new Map<HTMLElement, string>();
  for (const well of wells) {
    // Hide the painters too: a descendant may explicitly set visibility to visible.
    for (const part of [well, ...well.querySelectorAll<HTMLElement>("img, canvas, [data-well]")]) {
      hidden.set(part, part.style.visibility);
      part.style.visibility = "hidden";
    }
  }
  return () => hidden.forEach((visibility, part) => (part.style.visibility = visibility));
}

/** The last drawn window, held while its replacement gets ready. Canvas pixels are copied too. */
export function holdWindow(hole: Element): { cover: HTMLElement; lift: () => void } | null {
  const root = document.getElementById("root");
  if (!root || !root.contains(hole)) return null;
  const cover = root.cloneNode(true) as HTMLElement;
  const originals = [root, ...root.querySelectorAll("*")];
  const copies = [cover, ...cover.querySelectorAll("*")];
  const lifted = copies[originals.indexOf(hole)] as HTMLElement | undefined;
  originals.forEach((original, i) => {
    const copy = copies[i]!;
    if (original instanceof HTMLCanvasElement && copy instanceof HTMLCanvasElement) {
      if (original.width && original.height) {
        try {
          copy.getContext("2d")?.drawImage(original, 0, 0);
        } catch {
          /* An unavailable canvas stays empty. */
        }
      }
    }
    copy.removeAttribute("id");
    copy.removeAttribute("data-testid");
    copy.removeAttribute("data-stage");
    copy.removeAttribute("data-step");
    if (copy.hasAttribute("data-anchor")) copy.setAttribute("data-travel-anchor", copy.getAttribute("data-anchor")!);
    if (copy.hasAttribute("data-transport")) copy.setAttribute("data-travel-transport", "");
    copy.removeAttribute("data-anchor");
    copy.removeAttribute("data-transport");
  });
  cover.dataset.travelCover = "";
  for (const child of cover.children) if (child instanceof HTMLElement) child.inert = true;
  cover.setAttribute("aria-hidden", "true");
  cover.classList.add(styles.cover!);
  document.body.append(cover);
  originals.forEach((original, i) => {
    copies[i]!.scrollTop = original.scrollTop;
    copies[i]!.scrollLeft = original.scrollLeft;
  });
  return {
    cover,
    lift: () => {
      if (lifted) hidePictureCopies(lifted, cover);
    },
  };
}

/** A picture's actual pixels, whether drawn on a canvas or kept in an image. */
export function pictureSource(from: Element): string | null {
  const img = from instanceof HTMLImageElement ? from : from.querySelector("img");
  if (img) return img.currentSrc || img.src;
  const canvas = from instanceof HTMLCanvasElement ? from : from.querySelector("canvas");
  try {
    return canvas?.toDataURL() ?? null;
  } catch {
    return null;
  }
}
