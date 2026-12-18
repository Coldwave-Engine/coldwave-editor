/**
 * The Animation layout's middle (rest frame 5): a picture at a whole number of screen pixels
 * to one of its own, each of its clips outlined on it (the picked one in full, the others
 * dashed) and named at its end, the frame showing now in the kit's red, and beside it the
 * preview: the thing that plays a clip as it stands at the step on the rail (the frame the
 * engine says its `Clip` shows), so the run played is the animation played. With no thing
 * playing a clip of the picture, the picked clip plays by itself at its own speed, and says so.
 * Behind the preview's frame, the frame before it (the onion skin, OnionBehind.tsx).
 */
import { useEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { followed, pickedClip, shownClips, useClips } from "./clipStore";
import { cellsOf, ENGINE_FPS, frameAt, type SheetClip } from "./clips";
import { projectFolder } from "./model";
import { sheet as readSheet } from "./sheets";
import { useStudio } from "./store";
import { grouped } from "./time";
import { OnionBehind } from "./OnionBehind";
import own from "./Clips.module.css";
import surface from "./Surface.module.css";

/** Room kept at the picture's left, for nothing but air, as the frame draws it. */
const LEFT = 64;
/** From the picture's right edge to the preview. */
const GAP = 70;
/** The preview's room: its card and the air after it. */
const PREVIEW = 214;
/** Air kept above and below the picture. */
const AIR = 24;
/** The preview's frame is about this tall. */
const PREVIEW_TALL = 136;

/** The size of the element, as it is laid out. */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watcher?.observe(el);
    read();
    return () => watcher?.disconnect();
  }, []);
  return [ref, size] as const;
}

/** A picture of the game's folder, once read; null while it is not (or cannot be). */
function usePicture(path: string | null | undefined): HTMLImageElement | null {
  const project = useStudio((s) => s.project);
  const [picture, setPicture] = useState<{ of: string; image: HTMLImageElement | null } | null>(null);
  const full = project && path ? `${projectFolder(project)}/${path}` : null;
  useEffect(() => {
    if (!full) return;
    let current = true;
    void readSheet(full).then((image) => current && setPicture({ of: full, image }));
    return () => {
      current = false;
    };
  }, [full]);
  return picture && picture.of === full ? picture.image : null;
}

/** The seconds since the element showed, a tick a frame of the screen: for a clip played by itself. */
function useSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) return;
    const from = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      setSeconds((now - from) / 1000);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [running]);
  return running ? seconds : 0;
}

export function ClipSheet() {
  const tx = useTx();
  const written = useClips((s) => s.written);
  const sheet = useClips((s) => s.sheet);
  const file = useClips((s) => s.file);
  const picked = useClips(pickedClip);
  const players = useClips((s) => s.players);
  const selection = useStudio((s) => s.selection);
  const step = useStudio((s) => s.step);
  const clips = shownClips({ written, sheet });
  const image = usePicture(sheet);
  const [ref, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);

  // The thing at the rail, when one plays a clip of this picture; else the picked clip by itself.
  const player = followed(players, selection, picked?.name ?? null, clips);
  const playing = player ? (clips.find((c) => c.name === player.clip) ?? null) : null;
  const alone = !playing;
  const seconds = useSeconds(alone && picked !== null && image !== null);
  const shown = playing ?? picked;
  const count = Math.max(1, shown?.count ?? 1);
  const frame = shown ? (playing && player ? Math.min(player.frame, count - 1) : frameAt(shown, seconds)) : 0;
  const cell = shown ? cellsOf(shown)[frame] : undefined;

  const [w, h] = image ? [image.naturalWidth, image.naturalHeight] : [0, 0];
  const scale =
    w && h && size.w
      ? Math.max(1, Math.floor(Math.min((size.w - LEFT - GAP - PREVIEW) / w, (size.h - 2 * AIR) / h)))
      : 1;
  const top = Math.max(AIR, Math.round((size.h - h * scale) / 2));

  useEffect(() => {
    const pen = canvas.current?.getContext("2d");
    if (!pen || !image) return;
    pen.clearRect(0, 0, w, h);
    pen.drawImage(image, 0, 0);
  }, [image, w, h]);

  const key = cell ? `${cell.x},${cell.y},${cell.w},${cell.h}` : "";
  useEffect(() => {
    const pen = preview.current?.getContext("2d");
    if (!pen || !image || !cell) return;
    pen.clearRect(0, 0, cell.w, cell.h);
    pen.drawImage(image, cell.x, cell.y, cell.w, cell.h, 0, 0, cell.w, cell.h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, key]);

  const rest =
    written === null
      ? tx`Reading ${file}…`
      : written.clips === null
        ? tx`${file} has no [clips] table: an animation's clips are declared there.`
        : clips.length === 0
          ? tx`The [clips] table of ${file} is empty.`
          : !sheet
            ? tx("These clips name no picture: each plays on the picture of the sprite that plays it.")
            : image === null
              ? tx`${sheet} is not a picture the editor can read.`
              : null;

  // The grid: a line each frame across, and one at each clip's top.
  const across = picked?.frame?.[0] ?? clips.find((c) => c.frame)?.frame?.[0] ?? 0;
  const columns = across > 0 ? Array.from({ length: Math.floor(w / across) + 1 }, (_, i) => i * across) : [];
  const rows = [...new Set(clips.map((c) => c.at?.[1] ?? 0))].filter((y) => y < h);
  const X = (x: number) => LEFT + x * scale;
  const Y = (y: number) => top + y * scale;
  const previewScale = cell ? Math.max(1, Math.floor(PREVIEW_TALL / cell.h)) : 1;
  const who = player ? (player.name ?? player.id) : "";
  const name = shown?.name ?? "";
  const at = `${frame + 1}`;
  const fps = shown ? (shown.fps ?? ENGINE_FPS) : ENGINE_FPS;

  return (
    <div
      ref={ref}
      className={own.sheet}
      data-testid="studio-clip-sheet"
      data-over-picture=""
      role="region"
      aria-label={sheet ? tx`The clips of ${sheet}` : tx("Clips")}
    >
      {rest ? (
        <p className={own.sheetRest}>{rest}</p>
      ) : (
        image && (
          <>
            <canvas
              ref={canvas}
              className={own.sheetPicture}
              width={w}
              height={h}
              style={{ left: LEFT, top, width: w * scale, height: h * scale }}
              role="img"
              aria-label={sheet ?? ""}
              data-scale={scale}
            />
            <svg className={own.sheetOver} width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}>
              <g className={own.grid}>
                {columns.map((x) => (
                  <path key={`c${x}`} d={`M${X(x) + 0.5} ${top}v${h * scale}`} />
                ))}
                {rows.map((y) => (
                  <path key={`r${y}`} d={`M${LEFT} ${Y(y) + 0.5}h${w * scale}`} />
                ))}
                <path d={`M${LEFT} ${top + h * scale - 0.5}h${w * scale}`} />
              </g>
              {clips.map((clip) => (
                <ClipBox key={clip.name} clip={clip} on={clip.name === picked?.name} X={X} Y={Y} scale={scale} />
              ))}
              {cell && (
                <rect
                  className={own.now}
                  data-testid="studio-clip-now"
                  data-frame={frame}
                  data-clip={name}
                  x={X(cell.x) - 1.5}
                  y={Y(cell.y) - 1.5}
                  width={cell.w * scale + 3}
                  height={cell.h * scale + 3}
                />
              )}
            </svg>
            {cell && (
              <div
                className={own.preview}
                data-testid="studio-clip-preview"
                style={{ left: LEFT + w * scale + GAP, top: top + 40 }}
              >
                <b>{alone ? tx`${name}, by itself` : tx`${who}, at the rail`}</b>
                <div className={own.stack}>
                  {shown && (
                    <OnionBehind
                      image={image}
                      clip={shown}
                      frame={frame}
                      scale={previewScale}
                      entity={alone ? null : (player?.id ?? null)}
                    />
                  )}
                  <canvas
                    ref={preview}
                    width={cell.w}
                    height={cell.h}
                    style={{ width: cell.w * previewScale, height: cell.h * previewScale }}
                    role="img"
                    aria-label={tx`Frame ${at} of ${name}`}
                  />
                </div>
                <span>
                  {alone
                    ? tx`${name} · frame ${at} of ${count} · ${fps} a second`
                    : tx`${name} · frame ${at} of ${count} · step ${grouped(step)}`}
                </span>
              </div>
            )}
          </>
        )
      )}
      {image && !rest && <span className={surface.zoomCorner}>{`${scale * 100}%`}</span>}
    </div>
  );
}

/** A clip's frames as one outline on the picture, its name after its last frame: a press picks it. */
function ClipBox({
  clip,
  on,
  X,
  Y,
  scale,
}: {
  clip: SheetClip;
  on: boolean;
  X: (x: number) => number;
  Y: (y: number) => number;
  scale: number;
}) {
  const cells = cellsOf(clip);
  const first = cells[0];
  if (!first) return null;
  const wide = cells.length * first.w * scale;
  return (
    <g data-clip-box={clip.name} data-on={on || undefined}>
      <rect
        className={own.clipBox}
        x={X(first.x) + 0.5}
        y={Y(first.y) + 0.5}
        width={wide - 1}
        height={first.h * scale - 1}
        onClick={() => void executeAction("studio.clip.pick", clip.name)}
      />
      <text className={own.clipName} x={X(first.x) + wide + 10} y={Y(first.y) + (first.h * scale) / 2 + 4}>
        {clip.name}
      </text>
    </g>
  );
}
