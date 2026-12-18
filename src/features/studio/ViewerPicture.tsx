/**
 * A picture or an atlas in the viewer. A picture the project file's clips cut (`[clips]`)
 * opens playing its first clip at once, at the clip's own rate, with the frames under it to
 * scrub, the rate changed for this preview only (the file is never written), onion skin off
 * until asked, and the sheet one press away. Any other picture, an atlas, and the sheet are
 * shown at true pixels, nearest, on a checker where they are clear: the wheel zooms at the
 * pointer, 1:1 and Fit are one press each, and the pixel under the pointer is said. An atlas's
 * frames are outlined where the engine's cook says they are (`assets.cooked`).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { picture, usePage } from "./AssetOpen";
import { useCooked, type Frame } from "./assetsCooked";
import { cellsOf, clipsOf, ENGINE_FPS, frameAt, type SheetClip } from "./clips";
import { useStudio } from "./store";
import { useViewer } from "./viewer";
import {
  clipLength,
  clockOf,
  frameStart,
  heldAt,
  hold,
  nextRate,
  play,
  rateWords,
  seek,
  timeOf,
  withRate,
  type Clock,
} from "./viewerClock";
import type { Shown } from "./AssetViewer";
import surface from "./Surface.module.css";
import loopLook from "./LoopButton.module.css";
import look from "./Viewer.module.css";

type Source = HTMLImageElement | HTMLCanvasElement;
const sizeOf = (s: Source) =>
  "naturalWidth" in s ? { w: s.naturalWidth, h: s.naturalHeight } : { w: s.width, h: s.height };

/** The project file's clips cut from `path`, as written now. */
function useClipsOn(path: string): SheetClip[] {
  const project = useStudio((s) => s.project);
  const info = useStudio((s) => s.info);
  const [clips, setClips] = useState<{ of: string; clips: SheetClip[] } | null>(null);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void call(commands.fsReadText(project))
      .then(
        (text) => clipsOf(text).clips ?? [],
        () => [],
      )
      .then((all) => current && setClips({ of: path, clips: all.filter((c) => c.image === path) }));
    return () => {
      current = false;
    };
  }, [project, path, info]);
  return clips?.of === path ? clips.clips : [];
}

/** The first picture is up: how long since the viewer was asked for it, on the viewer for anyone to read. */
function markShown(from: HTMLElement | null) {
  const viewer = from?.closest<HTMLElement>("[data-viewer]");
  if (!viewer || viewer.dataset.firstMs) return;
  viewer.dataset.firstMs = String(Math.round(performance.now() - useViewer.getState().asked));
}

export function ViewerPicture({
  path,
  full,
  atlas,
  shown,
}: {
  path: string;
  full: string;
  atlas: boolean;
  shown: Shown;
}) {
  const tx = useTx();
  const cooked = useCooked(path);
  const page = usePage(path, atlas ? cooked : null);
  const [own, setOwn] = useState<HTMLImageElement | null | "unread">(null);
  useEffect(() => {
    if (atlas) return;
    let current = true;
    void picture(full).then((image) => current && setOwn(image ?? "unread"));
    return () => {
      current = false;
    };
  }, [full, atlas]);
  const source: Source | null = atlas ? page : own === "unread" ? null : own;
  const clips = useClipsOn(path);
  const playable = clips.filter((c) => cellsOf(c).length > 0);
  const [sheet, setSheet] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const clip = playable.find((c) => c.name === picked) ?? playable[0] ?? null;
  const filter = useStudio((s) => s.info?.filter ?? null);
  const frames = atlas && cooked && cooked !== "refused" ? (cooked.frames ?? []) : null;
  const size = source ? sizeOf(source) : null;
  // The head's facts: the picture's size, its filter, what the cook made it with; an atlas's frames.
  useEffect(() => {
    if (cooked && cooked !== "refused" && cooked.problem) return shown.say(cooked.problem);
    if (!size) return shown.say(own === "unread" ? tx("The editor cannot read this picture.") : null);
    const importer = cooked && cooked !== "refused" ? cooked.importer : null;
    // What the engine's cook says of the picture beyond its size (r185: whether it is sRGB, its levels).
    const said = (cooked && cooked !== "refused" ? cooked.picture : null) as {
      srgb?: unknown;
      levels?: unknown;
    } | null;
    const srgb = said?.srgb === true ? "sRGB" : null;
    const levels =
      typeof said?.levels === "number" ? (said.levels === 1 ? tx("1 level") : tx`${said.levels} levels`) : null;
    const facts = atlas
      ? [
          frames ? (frames.length === 1 ? tx("1 frame") : tx`${frames.length} frames`) : null,
          tx`page ${size.w} × ${size.h}`,
        ]
      : [`${size.w} × ${size.h}`, filter, srgb, levels, importer ? tx`cooked as ${importer}` : null];
    shown.say(
      facts.filter(Boolean).join(" · "),
      playable.length
        ? playable.length === 1
          ? tx("Picture · 1 animation")
          : tx`Picture · ${playable.length} animations`
        : undefined,
    );
  });
  if (!atlas && own === "unread")
    return (
      <div className={look.room} data-room="picture">
        <p className={look.say}>{tx("The editor cannot read this picture.")}</p>
      </div>
    );
  if (clip && source && !sheet)
    return (
      <Animation
        key={clip.name}
        source={source}
        clips={playable}
        clip={clip}
        pick={setPicked}
        showSheet={() => setSheet(true)}
        shown={shown}
        path={path}
      />
    );
  return (
    <Sheet
      source={source}
      path={path}
      outlines={frames ?? (clip ? cellsOf(clip).map((c, i) => ({ ...c, name: `${clip.name} ${i}` })) : [])}
      back={playable.length ? () => setSheet(false) : null}
      shown={shown}
      refused={atlas && (cooked === "refused" || Boolean(cooked && cooked.problem))}
    />
  );
}

/**
 * The checker behind clear pixels, in the kit's two surfaces, drawn at the screen's pixels over
 * the whole of what holds it; drawn again when it is resized or the theme changes.
 */
function Checker() {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    const box = c?.parentElement;
    if (!c || !box) return;
    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(box.clientWidth * ratio));
      const h = Math.max(1, Math.round(box.clientHeight * ratio));
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      if (!g) return;
      const css = getComputedStyle(c);
      g.fillStyle = css.getPropertyValue("--s3");
      g.fillRect(0, 0, w, h);
      g.fillStyle = css.getPropertyValue("--s2");
      const n = Math.round(8 * ratio);
      for (let y = 0; y < h; y += n) for (let x = (y / n) % 2 ? 0 : n; x < w; x += 2 * n) g.fillRect(x, y, n, n);
    };
    draw();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(draw) : null;
    watch?.observe(box);
    const themes = new MutationObserver(draw);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => {
      watch?.disconnect();
      themes.disconnect();
    };
  }, []);
  return <canvas ref={ref} className={look.checker} aria-hidden />;
}

/** The zooms the wheel steps through: fractions below a pixel a pixel, whole screen pixels above. */
const ZOOMS = [0.125, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];

/** The largest zoom that shows all of a `w` × `h` picture in a room of `rw` × `rh`: whole above 1. */
export function fitZoom(w: number, h: number, rw: number, rh: number): number {
  const k = Math.min((rw - 32) / w, (rh - 32) / h);
  if (k >= 1) return Math.min(64, Math.floor(k));
  return ZOOMS.filter((z) => z <= k).at(-1) ?? ZOOMS[0]!;
}

function Sheet({
  source,
  path,
  outlines,
  back,
  shown,
  refused,
}: {
  source: Source | null;
  path: string;
  outlines: Frame[];
  back: (() => void) | null;
  shown: Shown;
  refused: boolean;
}) {
  const tx = useTx();
  const room = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [roomSize, setRoomSize] = useState<{ w: number; h: number } | null>(null);
  const [under, setUnder] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const size = source ? sizeOf(source) : null;
  useEffect(() => {
    shown.play(null);
  });
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const measure = () => setRoomSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watch?.observe(el);
    return () => watch?.disconnect();
  }, []);
  const k = size && roomSize ? (zoom === "fit" ? fitZoom(size.w, size.h, roomSize.w, roomSize.h) : zoom) : 1;
  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c || !source) return;
    const { w, h } = sizeOf(source);
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.drawImage(source, 0, 0);
    markShown(c);
  }, [source]);
  // The wheel zooms about the point under the pointer, which stays under it.
  const wheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = room.current;
    if (!el || !size) return;
    e.preventDefault();
    const at = ZOOMS.findIndex((z) => z >= k);
    const next =
      ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (at < 0 ? ZOOMS.length - 1 : at) + (e.deltaY < 0 ? 1 : -1)))]!;
    if (next === k) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left + el.scrollLeft) / k;
    const py = (e.clientY - r.top + el.scrollTop) / k;
    setZoom(next);
    requestAnimationFrame(() => {
      el.scrollLeft = px * next - (e.clientX - r.left);
      el.scrollTop = py * next - (e.clientY - r.top);
    });
  };
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvas.current;
    if (!c || !size) return;
    const r = c.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * size.w);
    const y = Math.floor(((e.clientY - r.top) / r.height) * size.h);
    if (x < 0 || y < 0 || x >= size.w || y >= size.h) return setUnder(null);
    const [red, green, blue, alpha] =
      c.getContext("2d", { willReadFrequently: true })?.getImageData(x, y, 1, 1).data ?? [];
    const hex = [red, green, blue].map((v) => (v ?? 0).toString(16).padStart(2, "0")).join("");
    setUnder(`x ${x} y ${y} · #${hex} · ${tx`alpha ${alpha ?? 0}`}`);
  };
  const outlined = outlines[frame] ?? null;
  return (
    <>
      <div className={look.body}>
        {outlines.length > 0 && (
          <div className={look.side} role="listbox" aria-label={tx("Frames")}>
            <h4 className={look.sideHead}>{tx("Frames")}</h4>
            {outlines.map((f, i) => (
              <button
                type="button"
                role="option"
                key={`${f.name}${i}`}
                aria-selected={i === frame}
                className={look.row}
                data-frame={f.name}
                onClick={() => setFrame(i)}
              >
                <span className={look.rowName}>{f.name}</span>
                <span className={look.rowSays}>
                  {f.x} {f.y} {f.w} {f.h}
                </span>
              </button>
            ))}
          </div>
        )}
        <div ref={room} className={clsx(look.room, look.zoomRoom)} data-room="sheet" onWheel={wheel}>
          {refused ? (
            <p className={look.say}>{tx("The engine does not say what this file holds.")}</p>
          ) : (
            <div className={look.paper} style={{ width: (size?.w ?? 0) * k, height: (size?.h ?? 0) * k }}>
              <Checker />
              <canvas
                ref={canvas}
                className={look.pixels}
                style={{ width: (size?.w ?? 0) * k, height: (size?.h ?? 0) * k }}
                data-zoom={k}
                aria-label={tx`${path} at ${k}×`}
                role="img"
                onPointerMove={point}
                onPointerLeave={() => setUnder(null)}
              />
              {outlines.map((f, i) => (
                <i
                  key={`${f.name}${i}`}
                  className={look.outline}
                  data-on={i === frame || undefined}
                  style={{ left: f.x * k, top: f.y * k, width: f.w * k, height: f.h * k }}
                  onClick={() => setFrame(i)}
                />
              ))}
            </div>
          )}
          {outlined && (
            <span className={look.tagLeft}>
              {outlined.name} · {outlined.x} {outlined.y} {outlined.w} {outlined.h}
            </span>
          )}
        </div>
      </div>
      <div className={surface.transport}>
        <div className={surface.keys} role="toolbar" aria-label={tx("Zoom")}>
          {back && (
            <button
              type="button"
              className={clsx(surface.key, surface.speed)}
              onClick={back}
              aria-label={tx("Play the animation")}
            >
              <Icon name="play" solid />
            </button>
          )}
          <button
            type="button"
            className={clsx(surface.key, surface.speed)}
            aria-pressed={zoom === "fit"}
            onClick={() => setZoom("fit")}
          >
            {tx("Fit")}
          </button>
          <button
            type="button"
            className={clsx(surface.key, surface.speed)}
            aria-pressed={zoom === 1}
            onClick={() => setZoom(1)}
          >
            1:1
          </button>
          {outlines.length > 1 && (
            <>
              <button
                type="button"
                className={surface.key}
                aria-label={tx("The frame before")}
                onClick={() => setFrame((frame - 1 + outlines.length) % outlines.length)}
              >
                <Icon name="stepb" solid />
              </button>
              <button
                type="button"
                className={surface.key}
                aria-label={tx("The next frame")}
                onClick={() => setFrame((frame + 1) % outlines.length)}
              >
                <Icon name="stepf" solid />
              </button>
            </>
          )}
        </div>
        <span className={surface.clock}>
          <span className={surface.clockNow} data-testid="viewer-zoom">
            {k}×
          </span>{" "}
          {outlines.length > 1 && (
            <span className={surface.clockOf}>{tx`frame ${frame + 1} of ${outlines.length}`}</span>
          )}
        </span>
        <span className={look.grow} />
        <span className={look.quiet} data-testid="viewer-pixel">
          {under ?? tx("The wheel zooms at the pointer")}
        </span>
      </div>
      <div className={look.foot}>
        <span>{tx("Shown at true pixels, nearest · the file is never written")}</span>
        <span className={look.grow} />
        <span className={look.footPath}>{path}</span>
      </div>
    </>
  );
}

/** A clip of the picture playing: at once, at its own rate, the frames under it to scrub. */
function Animation({
  source,
  clips,
  clip,
  pick,
  showSheet,
  shown,
  path,
}: {
  source: Source;
  clips: SheetClip[];
  clip: SheetClip;
  pick: (name: string) => void;
  showSheet: () => void;
  shown: Shown;
  path: string;
}) {
  const tx = useTx();
  const projectFile = useStudio((s) => s.project?.replace(/^.*[\\/]/, "") ?? "");
  const cells = useMemo(() => cellsOf(clip), [clip]);
  const fps = clip.fps ?? ENGINE_FPS;
  const [loop, setLoop] = useState(clip.loop);
  const played = { count: cells.length, fps, loop };
  const length = clipLength(played);
  // It plays the moment it opens: a picture moving is the point.
  const [clock, setClock] = useState<Clock>(() => play(heldAt(), performance.now()));
  const [frame, setFrame] = useState(0);
  const [onion, setOnion] = useState(false);
  const stage = useRef<HTMLCanvasElement>(null);
  const room = useRef<HTMLDivElement>(null);
  const [roomSize, setRoomSize] = useState<{ w: number; h: number } | null>(null);
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const playing = clock.at !== null;
  const toggle = () => setClock(playing ? hold(clock, performance.now()) : play(clock, performance.now()));
  useEffect(() => {
    shown.play(toggle);
  });
  // The frame follows the clock every screen frame; drawn again only when it changes.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const c = clockRef.current;
      const t = timeOf(c, performance.now());
      setFrame(frameAt(played, t));
      if (!loop && t >= length && c.at !== null) setClock(hold(heldAt(length - 1e-6, c.rate), performance.now()));
      else if (c.at !== null) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, loop, cells.length, fps]);
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const measure = () => setRoomSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watch?.observe(el);
    return () => watch?.disconnect();
  }, []);
  const cell = cells[Math.min(frame, cells.length - 1)]!;
  const k = roomSize ? fitZoom(cell.w, cell.h, roomSize.w, roomSize.h) : 1;
  useLayoutEffect(() => {
    const c = stage.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    c.width = cell.w;
    c.height = cell.h;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, cell.w, cell.h);
    const before = cells[(frame - 1 + cells.length) % cells.length];
    if (onion && before && cells.length > 1) {
      g.globalAlpha = 0.3;
      g.drawImage(source, before.x, before.y, before.w, before.h, 0, 0, cell.w, cell.h);
      g.globalAlpha = 1;
    }
    g.drawImage(source, cell.x, cell.y, cell.w, cell.h, 0, 0, cell.w, cell.h);
    markShown(c);
  }, [source, cell, frame, onion, cells]);
  const goTo = (f: number) => setClock(seek(hold(clock, performance.now()), frameStart(played, f), performance.now()));
  const strip = useRef<HTMLDivElement>(null);
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const tiles = [...(strip.current?.querySelectorAll<HTMLElement>("[data-cell]") ?? [])];
    const at = tiles.findIndex((t) => e.clientX < t.getBoundingClientRect().right);
    goTo(at < 0 ? tiles.length - 1 : at);
  };
  const t = timeOf(clock, performance.now());
  return (
    <>
      <div className={look.body}>
        <div className={look.side}>
          <h4 className={look.sideHead}>{tx("Animations")}</h4>
          <div role="listbox" aria-label={tx("Animations")}>
            {clips.map((c) => (
              <button
                type="button"
                role="option"
                key={c.name}
                aria-selected={c.name === clip.name}
                className={look.row}
                data-clip={c.name}
                onClick={() => pick(c.name)}
              >
                <span className={look.rowName}>{c.name}</span>
                <span className={look.rowSays}>
                  {cellsOf(c).length} · {c.fps ?? ENGINE_FPS}/s
                </span>
              </button>
            ))}
          </div>
          <h4 className={look.sideHead}>{tx("Show")}</h4>
          <button type="button" className={look.row} onClick={showSheet} data-testid="viewer-sheet">
            <span className={look.rowName}>{tx("The sheet")}</span>
          </button>
          <button
            type="button"
            className={look.row}
            aria-pressed={onion}
            onClick={() => setOnion(!onion)}
            data-testid="viewer-onion"
          >
            <span className={look.rowName}>{tx("Onion skin")}</span>
            <span className={look.rowSays}>{onion ? tx("on") : tx("off")}</span>
          </button>
        </div>
        <div ref={room} className={look.room} data-room="animation">
          <Checker />
          <canvas
            ref={stage}
            className={look.pixels}
            style={{ width: cell.w * k, height: cell.h * k }}
            role="img"
            aria-label={tx`${clip.name}, frame ${frame + 1} of ${cells.length}`}
            data-frame={frame}
          />
          <span className={look.tagLeft} data-testid="viewer-frame">
            {tx`frame ${frame + 1} of ${cells.length}`} · {cell.x} {cell.y} {cell.w} {cell.h}
          </span>
          <span className={look.tagRight}>{k}×</span>
        </div>
      </div>
      <div className={surface.transport}>
        <div className={surface.keys} role="toolbar" aria-label={tx("Animation")}>
          <button
            type="button"
            className={surface.key}
            aria-label={tx("The frame before")}
            onClick={() => goTo((frame - 1 + cells.length) % cells.length)}
          >
            <Icon name="stepb" solid />
          </button>
          <button
            type="button"
            className={clsx(surface.key, surface.keyMain)}
            aria-label={tx(playing ? "Pause" : "Play")}
            title={tx(playing ? "Pause  Space" : "Play  Space")}
            aria-pressed={playing}
            data-testid="viewer-play"
            onClick={toggle}
          >
            {playing ? <Icon name="pause" /> : <Icon name="play" solid />}
          </button>
          <button
            type="button"
            className={surface.key}
            aria-label={tx("The next frame")}
            onClick={() => goTo((frame + 1) % cells.length)}
          >
            <Icon name="stepf" solid />
          </button>
          <button
            type="button"
            className={clsx(surface.key, loopLook.loop)}
            aria-label={tx("Loop")}
            title={tx("Loop, for this preview")}
            aria-pressed={loop}
            onClick={() => setLoop(!loop)}
          >
            <Icon name="loop" />
          </button>
          <button
            type="button"
            className={clsx(surface.key, surface.speed)}
            aria-label={tx`Rate, ${rateWords(clock.rate)} for this preview`}
            title={tx("Rate, for this preview only")}
            data-testid="viewer-rate"
            onClick={() => setClock(withRate(clock, nextRate(clock.rate), performance.now()))}
          >
            {rateWords(clock.rate)}
          </button>
        </div>
        <span className={surface.clock}>
          <span className={surface.clockNow}>{clockOf(loop && length ? t % length : Math.min(t, length))}</span>{" "}
          <span className={surface.clockOf}>{tx`of ${clockOf(length)} · ${fps} frames a second`}</span>
        </span>
        <span className={look.grow} />
        <span className={look.quiet}>
          {clip.loop
            ? tx`${clip.name} · loops, as the project file writes it`
            : tx`${clip.name} · plays once, as the project file writes it`}
        </span>
      </div>
      <div
        ref={strip}
        className={look.strip}
        role="slider"
        aria-label={tx("The clip's frames")}
        aria-valuemin={1}
        aria-valuemax={cells.length}
        aria-valuenow={frame + 1}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          scrub(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e);
        }}
      >
        {cells.map((c, i) => (
          <span key={i} className={look.cell} data-cell={i} aria-current={i === frame || undefined}>
            <CellThumb source={source} cut={c} />
            <small>{i}</small>
          </span>
        ))}
      </div>
      <div className={look.foot}>
        <span>{tx`Rate here ${rateWords(clock.rate)} · the file is never written`}</span>
        <span className={look.grow} />
        <span className={look.footPath}>
          {path} · {projectFile}:{clip.line}
        </span>
      </div>
    </>
  );
}

function CellThumb({ source, cut }: { source: Source; cut: { x: number; y: number; w: number; h: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    c.width = cut.w;
    c.height = cut.h;
    g.imageSmoothingEnabled = false;
    g.drawImage(source, cut.x, cut.y, cut.w, cut.h, 0, 0, cut.w, cut.h);
  }, [source, cut]);
  const k = Math.max(1, Math.floor(Math.min(44 / cut.w, 44 / cut.h)));
  return <canvas ref={ref} className={look.pixels} style={{ width: cut.w * k, height: cut.h * k }} aria-hidden />;
}
