/**
 * The onion skin in the Animation layout (make frame 4), where this layout shows the thing as
 * it plays: behind the preview's frame, the frame before it, drawn faintly, outlined dashed and
 * named "the frame before". For a thing at the rail it stands where the thing stood when that
 * frame was up, as the engine's run says (onion.ts) and the picture shows the world; for a clip
 * playing by itself, behind the frame. Nothing is drawn before the first frame of a clip that
 * does not loop, or with the onion off (the Inspector's Onion row).
 */
import { useEffect, useRef } from "react";
import { useTx } from "@/platform/i18n";
import type { SheetClip } from "./clips";
import { cellsOf, ENGINE_FPS } from "./clips";
import { forgetBack, frameBefore, readBack, useOnion } from "./onion";
import { useShownView } from "./Rulers";
import { useStudio } from "./store";
import own from "./Clips.module.css";

export function OnionBehind({
  image,
  clip,
  frame,
  scale,
  entity,
}: {
  image: HTMLImageElement;
  clip: SheetClip;
  /** The frame shown, from 0. */
  frame: number;
  /** Screen pixels to one of the picture's. */
  scale: number;
  /** The thing at the rail; null: the clip plays by itself. */
  entity: string | null;
}) {
  const tx = useTx();
  const { on, share, back } = useOnion();
  const playing = useStudio((s) => s.playing);
  const step = useStudio((s) => s.step);
  const picture = useStudio((s) => s.picture);
  const box = useStudio((s) => (entity ? (s.boxes.find((b) => b.id === entity) ?? null) : null));
  const view = useShownView();
  const cells = cellsOf(clip);
  const before = on ? frameBefore(frame, cells.length, clip.loop) : null;
  const cell = before === null ? null : (cells[before] ?? null);
  const fps = clip.fps ?? ENGINE_FPS;

  useEffect(() => {
    if (before === null || entity === null || playing) return forgetBack();
    void readBack(entity, before, fps, step);
  }, [before, entity, playing, fps, step]);

  const canvas = useRef<HTMLCanvasElement>(null);
  const cut = cell ? `${cell.x},${cell.y},${cell.w},${cell.h}` : null;
  useEffect(() => {
    const pen = canvas.current?.getContext("2d");
    if (!pen || !cut) return;
    const [x, y, w, h] = cut.split(",").map(Number) as [number, number, number, number];
    pen.clearRect(0, 0, w, h);
    pen.drawImage(image, x, y, w, h, 0, 0, w, h);
    canvas.current!.dataset.drawn = "true";
  }, [image, cut]);
  if (!cell) return null;

  // Where the thing stood then, in the preview's pixels: world units to the picture's pixels as the
  // picture shows the world, then the picture's to the sheet's as the thing's box holds its frame.
  let [dx, dy] = [0, 0];
  const { left, right, top, bottom } = view ?? {};
  const known =
    back !== null &&
    back.entity === entity &&
    back.step === step &&
    box !== null &&
    box.w > 0 &&
    box.h > 0 &&
    picture !== null &&
    left != null &&
    right != null &&
    top != null &&
    bottom != null &&
    right !== left &&
    top !== bottom;
  if (known) {
    const perX = (picture.width / (right - left)) * (cell.w / box.w) * scale;
    const perY = (picture.height / (top - bottom)) * (cell.h / box.h) * scale;
    dx = back.dx * perX;
    dy = -back.dy * perY;
  }
  return (
    <div
      className={own.onion}
      style={{ width: cell.w * scale, height: cell.h * scale, transform: `translate(${dx}px, ${dy}px)` }}
      data-testid="studio-onion"
      data-frame={before ?? undefined}
      data-at={known ? back.at : undefined}
      data-dx={Math.round(dx)}
      aria-hidden="true"
    >
      <canvas
        ref={canvas}
        width={cell.w}
        height={cell.h}
        style={{ opacity: share / 100 }}
        data-cut={cut ?? undefined}
      />
      <span className={own.onionTag}>{tx("the frame before")}</span>
    </div>
  );
}
