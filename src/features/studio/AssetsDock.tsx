/**
 * The assets opened large, in the dock under the game: the game's folders and the kinds of
 * its files on the left, every file drawn as what it is (a sheet as its frames, a tileset as
 * its cells, a sound as its wave, a font in its own letters, the open scene as its picture, a
 * script and another scene as their first lines), a field that finds a file by its name, its
 * kind or what uses it, the order and the view, and "Bring a file in". A file picked is the
 * inspector's: what it is, what uses it and where that is written, its size and when it
 * changed. A picture dragged into the game becomes a thing there.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { showContextMenu, T } from "@/ui";
import { CookedFace } from "./AssetOpen";
import { RunPart } from "./ViewerRun";
import { KIND_ICON, Places } from "./AssetPlaces";
import { Icon, type IconName } from "./Icon";
import { Icon as KitIcon } from "@/ui/kit/Icon";
import { useDock } from "./dock";
import { displayToGame, projectFolder } from "./model";
import { thingStem } from "./newThing";
import { hoverAt, usePick } from "./pick";
import { sheet } from "./sheets";
import { shownCanvas } from "./frames";
import { useHearing } from "./sound";
import { useShip } from "./ship";
import { useStudio } from "./store";
import {
  answers,
  changedText,
  cutCells,
  folderCounts,
  framesByGaps,
  KINDS,
  lengthText,
  shipsOf,
  sizeText,
  wavePeaks,
  type FileKind,
  type GameFile,
  type Use,
} from "./gameFiles";
import { sortName, sortRows } from "./assetsSort";
import { fileMenu } from "./FileMenu";
import { firstCell, onFilesMoved, shownFiles, useLibrary } from "./library";
import { onFilesStep } from "./trial";
import { AssetsModes } from "./AssetsModes";
import { useAssetsMode } from "./assetsMode";
import { SourceNote } from "./SourceNote";
import { SourcesView } from "./Sources";
import makeLook from "./make/Make.module.css";
import { ChainHead } from "./make/ChainHead";
import { MakeView } from "./make/MakeView";
import kit from "@/ui/kit/Kit.module.css";
import look from "./Assets.module.css";
import studioCss from "./Studio.module.css";
import styles from "./Surface.module.css";

/** The size of a tile's picture, inside its line. */
const TW = 102;
const TH = 62;

/** The type a drag of a picture from the browser carries: its path in the game's folder. */
export const DRAGGED_PICTURE = "application/x-coldwave-picture";

/** The Assets word in the dock line: it opens the browser over the timeline, and shuts it. */
export function AssetsTab() {
  const tx = useTx();
  const open = useDock((s) => s.panel === "assets");
  return (
    <button
      type="button"
      className={styles.dockTab}
      aria-expanded={open}
      data-on={open || undefined}
      onClick={() => void executeAction("studio.assets.show")}
    >
      {tx("Assets")}
    </button>
  );
}

/** The browser, as tall as the dock gives it. */
export function AssetsDock() {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const reloads = useStudio((s) => s.reloads.length);
  const state = useLibrary();
  const [query, setQuery] = useState("");
  const mode = useAssetsMode((s) => s.mode);
  // Read when it opens and when a file of the game changes.
  useEffect(() => {
    void executeAction("studio.assets.read");
  }, [project, reloads]);
  // ⌘Z or redo of files brought in: the folder is read again, and what came in goes.
  useEffect(() => onFilesStep(onFilesMoved), []);
  const files = useMemo(() => shownFiles(state), [state]);
  const found = useMemo(
    () => files.filter((f) => answers(f, query, state.kinds[f.path] ?? null, state.uses[f.path] ?? [])),
    [files, query, state.kinds, state.uses],
  );
  const folders = useMemo(() => folderCounts(state.files ?? []), [state.files]);
  const game = project ? projectFolder(project).replace(/^.*[\\/]/, "") : "";
  const placeName =
    "folder" in state.place
      ? state.place.folder || tx("every file")
      : "kind" in state.place
        ? tx(KINDS.find(([k]) => k === (state.place as { kind: FileKind }).kind)![1])
        : tx("Not used");
  const sortMenu = (e: MouseEvent<HTMLButtonElement>) => {
    const at = e.currentTarget.getBoundingClientRect();
    showContextMenu({ x: at.left, y: at.bottom + 4 }, sortRows(state.sort, tx));
  };
  return (
    <div className={look.dock} role="region" aria-label={tx("Assets")} data-testid="studio-assets">
      <div className={clsx(kit.head, look.head, mode === "make" && makeLook.assetsHead)}>
        <span className={kit.title}>{game}</span>
        <span className={kit.f}>/</span>
        {mode !== "files" ? null : <span className={look.place}>{placeName}</span>}
        <span className={clsx(kit.count, look.count)}>{state.files ? files.length : ""}</span>
        <AssetsModes />
        <span className={kit.grow} />
        {mode === "files" && (
          <>
            <label className={look.find}>
              <Icon name="find" small />
              <input
                type="search"
                aria-label={tx("Find a file")}
                placeholder={tx("Find a file, a kind, or what uses it")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.stopPropagation();
                    setQuery("");
                  }
                }}
              />
            </label>
            <button
              type="button"
              className={clsx(kit.btn, kit.quiet, look.sort)}
              aria-haspopup="menu"
              onClick={sortMenu}
            >
              {tx(sortName(state.sort))}
              <Icon name="cd" small />
            </button>
            <button
              type="button"
              className={kit.ib}
              aria-label={tx("Pictures")}
              title={tx("Pictures")}
              aria-pressed={state.view === "pictures"}
              onClick={() => void executeAction("studio.assets.view", { view: "pictures" })}
            >
              <Icon name="tiles" />
            </button>
            <button
              type="button"
              className={kit.ib}
              aria-label={tx("A list")}
              title={tx("A list")}
              aria-pressed={state.view === "list"}
              onClick={() => void executeAction("studio.assets.view", { view: "list" })}
            >
              {/* A list: the frame's own mark for it (Make's frame), three lines on the kit's 16 px box. */}
              <svg className={kit.i} viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.8 4h10.4M2.8 8h10.4M2.8 12h10.4" />
              </svg>
            </button>
          </>
        )}
        {mode === "make" && <ChainHead />}
        <span className={look.sep} />
        <button type="button" className={kit.btn} onClick={() => void executeAction("studio.assets.bringIn")}>
          <Icon name="plus" small />
          <T>Bring a file in</T>
        </button>
      </div>
      {mode === "sources" ? (
        <SourcesView />
      ) : mode === "make" ? (
        <MakeView />
      ) : (
        <div className={look.body}>
          <Places folders={folders} />
          {state.view === "pictures" ? (
            <div className={look.tiles} role="listbox" aria-label={tx("Files")}>
              {found.map((f) => (
                <Tile key={f.path} file={f} />
              ))}
            </div>
          ) : (
            <div className={look.list} role="listbox" aria-label={tx("Files")}>
              {found.map((f) => (
                <Line key={f.path} file={f} />
              ))}
            </div>
          )}
        </div>
      )}
      <Came />
    </div>
  );
}

/** What a tile says under its name: the frames, the cells, the lines, the things, the length. */
function useMeta(file: GameFile, kind: FileKind | null, extra: string | null): string {
  const tx = useTx();
  const uses = useLibrary((s) => s.uses[file.path]);
  const came = useLibrary((s) => s.came?.paths.includes(file.path) ?? false);
  if (came && !uses?.length) return tx("new · not used");
  if (extra) return extra;
  if (kind === "font") return `${tx("font")} · ${sizeText(file.size)}`;
  return sizeText(file.size);
}

/**
 * A file picked is brought into view where it is not: picked from elsewhere (the Inspector's
 * Image row, a file that came in), it may lie far under the fold. One in view stays where it is.
 */
function usePickedShown(picked: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked) ref.current?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return ref;
}

/** A file as a tile: its picture, its name, what it is in a word or two. */
function Tile({ file }: { file: GameFile }) {
  const picked = useLibrary((s) => s.picked === file.path);
  const shown = usePickedShown(picked);
  const kind = useLibrary((s) => s.kinds[file.path] ?? null);
  const [extra, setExtra] = useState<string | null>(null);
  const meta = useMeta(file, kind, extra);
  const picture = kind === "picture" || kind === "sheet" || kind === "tileset";
  const drag = (e: DragEvent<HTMLDivElement>) => {
    dragging = file.path;
    e.dataTransfer.setData(DRAGGED_PICTURE, file.path);
    e.dataTransfer.setData("text/plain", file.path);
    e.dataTransfer.effectAllowed = "copy";
  };
  return (
    <div
      ref={shown}
      role="option"
      aria-selected={picked}
      className={look.tile}
      data-asset={file.path}
      title={file.path}
      draggable={picture}
      onDragStart={picture ? drag : undefined}
      onDragEnd={() => (dragging = null)}
      onClick={() => void executeAction("studio.assets.pick", { path: file.path })}
      onDoubleClick={() => void executeAction("studio.assets.open", { path: file.path })}
      onContextMenu={(e) => fileMenu(e, file.path)}
    >
      <span className={look.face}>
        <Face file={file} kind={kind} say={setExtra} />
      </span>
      <span className={look.name}>{file.name}</span>
      <span className={look.meta}>{meta}</span>
    </div>
  );
}

/** A file as a line of the list. */
function Line({ file }: { file: GameFile }) {
  const tx = useTx();
  const [now] = useState(Date.now);
  const picked = useLibrary((s) => s.picked === file.path);
  const shown = usePickedShown(picked);
  const kind = useLibrary((s) => s.kinds[file.path] ?? null);
  return (
    <div
      ref={shown}
      role="option"
      aria-selected={picked}
      className={look.line}
      data-asset={file.path}
      onClick={() => void executeAction("studio.assets.pick", { path: file.path })}
      onDoubleClick={() => void executeAction("studio.assets.open", { path: file.path })}
      onContextMenu={(e) => fileMenu(e, file.path)}
    >
      <Icon name={kind ? KIND_ICON[kind] : "thing"} small className={look.placeIcon} />
      <span className={look.lineName}>{file.path}</span>
      <span className={look.lineKind}>{kind ? tx(KINDS.find(([k]) => k === kind)![1]) : ""}</span>
      <span className={look.lineSize}>{sizeText(file.size)}</span>
      <span className={look.lineSize}>{file.changed ? changedText(file.changed, now) : ""}</span>
    </div>
  );
}

/** The picture of a file, drawn as what it is. `say` gets the words under it, once known. */
function Face({ file, kind, say }: { file: GameFile; kind: FileKind | null; say: (words: string | null) => void }) {
  if (kind === "picture" || kind === "sheet" || kind === "tileset")
    return <PictureFace file={file} kind={kind} say={say} />;
  if (kind === "sound") return <SoundFace file={file} say={say} />;
  if (kind === "font") return <FontTile file={file} />;
  if (kind === "atlas" || kind === "model") return <CookedFace path={file.path} kind={kind} say={say} />;
  if (kind === "run") return <Icon name="play" />;
  if (kind === "scene") return <SceneFace file={file} say={say} />;
  return <TextFace file={file} say={say} />;
}

/** The size of a cell a sprite of the scenes cuts from this sheet (`src_w`, `src_h`), when one does. */
function useCell(path: string): { w: number; h: number } | null {
  const uses = useLibrary((s) => s.uses[path]);
  const project = useStudio((s) => s.project);
  const use = uses?.find((u) => u.what === "thing");
  const key = use && project ? `${project}:${use.file}:${use.line}` : null;
  const [found, setFound] = useState<{ key: string; cell: { w: number; h: number } | null } | null>(null);
  useEffect(() => {
    if (!use || !project || !key) return;
    let current = true;
    const setCell = (cell: { w: number; h: number } | null) => current && setFound({ key, cell });
    void call(commands.fsReadText(`${projectFolder(project)}/${use.file}`))
      .then((text) => {
        const line = text.split("\n")[use.line - 1] ?? "";
        const w = /\bsrc_w\s*=\s*(\d+)/.exec(line)?.[1];
        const h = /\bsrc_h\s*=\s*(\d+)/.exec(line)?.[1];
        const tile = /\btile\s*=\s*(\d+)/.exec(
          text
            .split("\n")
            .slice(use.line - 1, use.line + 6)
            .join("\n"),
        )?.[1];
        setCell(w && h ? { w: +w, h: +h } : tile ? { w: +tile, h: +tile } : null);
      })
      .catch(() => setCell(null));
    return () => {
      current = false;
    };
  }, [use, project, key]);
  return key && found?.key === key ? found.cell : null;
}

/** A picture: at its own pixels; a sheet as its first frame large over all its frames; a tileset as its cells. */
function PictureFace({ file, kind, say }: { file: GameFile; kind: FileKind; say: (words: string | null) => void }) {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const ref = useRef<HTMLCanvasElement>(null);
  const cell = useCell(file.path);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void sheet(`${projectFolder(project)}/${file.path}`).then((image) => {
      const pen = ref.current?.getContext("2d");
      if (!current || !image || !pen) return;
      const [w, h] = [image.naturalWidth, image.naturalHeight];
      pen.clearRect(0, 0, TW, TH);
      pen.imageSmoothingEnabled = false;
      if (kind === "tileset") {
        const t = cell?.w ?? 16;
        pen.drawImage(image, 3, 0);
        pen.fillStyle = "rgba(13, 15, 19, 0.55)";
        for (let x = 3 + t; x < Math.min(TW, w + 3); x += t) pen.fillRect(x - 1, 0, 1, TH);
        for (let y = t; y < Math.min(TH, h); y += t) pen.fillRect(0, y - 1, TW, 1);
        const tall = cell?.h ?? t;
        const cells = Math.floor(w / t) * Math.floor(h / tall);
        say(`${cells} ${tx("of")} ${t} × ${tall}`);
        return;
      }
      if (kind === "sheet") {
        const frames = cell ? cutCells(w, h, cell) : gapFrames(image);
        const first = frames[0];
        if (first) {
          const k = Math.max(1, Math.floor(Math.min(36 / first.h, (TW - 8) / first.w)));
          pen.drawImage(
            image,
            first.x,
            first.y,
            first.w,
            first.h,
            Math.round((TW - first.w * k) / 2),
            4,
            first.w * k,
            first.h * k,
          );
          const row = frames.slice(0, 8);
          const wide = row.reduce((sum, f) => sum + f.w + 2, -2);
          let x = Math.round((TW - wide) / 2);
          for (const f of row) {
            pen.drawImage(image, f.x, f.y, f.w, f.h, x, TH - f.h - 5, f.w, f.h);
            x += f.w + 2;
          }
          say(`${frames.length} ${tx("of")} ${first.w} × ${first.h}`);
          return;
        }
      }
      // At a whole scale that fits, or smaller, smoothly, when it does not fit at its own pixels.
      const k = Math.min(TW / w, TH / h);
      const scale = k >= 1 ? Math.floor(k) : k;
      pen.imageSmoothingEnabled = scale < 1;
      pen.drawImage(image, Math.round((TW - w * scale) / 2), Math.round((TH - h * scale) / 2), w * scale, h * scale);
      say(`${w} × ${h}`);
    });
    return () => {
      current = false;
    };
  }, [project, file.path, file.changed, kind, cell, say, tx]);
  return <canvas ref={ref} className={look.pixels} width={TW} height={TH} />;
}

function gapFrames(image: HTMLImageElement) {
  const c = document.createElement("canvas");
  [c.width, c.height] = [image.naturalWidth, image.naturalHeight];
  const pen = c.getContext("2d");
  if (!pen) return [];
  pen.drawImage(image, 0, 0);
  const data = pen.getImageData(0, 0, c.width, c.height).data;
  return framesByGaps(data, c.width, c.height).map((f) => ({ ...f, y: 0, h: c.height }));
}

/** A sound as its wave; held under the pointer, it plays, when the game's sound is on. */
function SoundFace({ file, say }: { file: GameFile; say: (words: string | null) => void }) {
  const hearing = useHearing((s) => s.on);
  const [wave, setWave] = useState<number[] | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const voice = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    let current = true;
    void call(commands.engineSound(file.path))
      .then(async (got) => {
        if (!current) return;
        setUrl(got);
        const bytes = await (await fetch(got)).arrayBuffer();
        const Context =
          window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const audio = await new Context().decodeAudioData(bytes);
        if (!current) return;
        setWave(wavePeaks(audio.getChannelData(0), 34));
        say(`${lengthText(audio.duration)} · ${sizeText(file.size)}`);
      })
      .catch(() => current && setWave([]));
    return () => {
      current = false;
    };
  }, [file.path, file.size, say]);
  const play = () => {
    if (!hearing || !url) return;
    voice.current?.pause();
    voice.current = new Audio(url);
    voice.current.onended = () => setPlaying(false);
    setPlaying(true);
    void voice.current.play().catch(() => setPlaying(false));
  };
  const stop = () => {
    voice.current?.pause();
    setPlaying(false);
  };
  return (
    <svg
      className={look.wave}
      width={TW}
      height={TH}
      viewBox={`0 0 ${TW} ${TH}`}
      data-playing={playing || undefined}
      onPointerEnter={play}
      onPointerLeave={stop}
    >
      {(wave ?? []).map((peak, i) => {
        const h = Math.max(2, Math.round(52 * peak));
        return <rect key={i} x={3 + i * 2.85} y={31 - h / 2} width={1.6} height={h} rx={0.8} fill="currentColor" />;
      })}
      {playing && <path className={look.playhead} d="M.5 5V57" />}
    </svg>
  );
}

/** A font as the game's own name written in it. */
function FontTile({ file }: { file: GameFile }) {
  const project = useStudio((s) => s.project);
  const [family, setFamily] = useState<string | null>(null);
  useEffect(() => {
    if (!project || typeof FontFace === "undefined") return;
    let current = true;
    const name = `vx-asset-${file.path.replace(/[^\w]/g, "-")}`;
    void call(commands.fsReadRange(`${projectFolder(project)}/${file.path}`, 0, file.size))
      .then(async (range) => {
        const bytes = Uint8Array.from(atob(range.data), (c) => c.charCodeAt(0));
        const face = await new FontFace(name, bytes).load();
        document.fonts.add(face);
        if (current) setFamily(name);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [project, file.path, file.size]);
  const game = project ? projectFolder(project).replace(/^.*[\\/]/, "") : "";
  return (
    <span className={look.font} style={family ? { fontFamily: family } : undefined}>
      {family ? game.toUpperCase() : "Aa"}
    </span>
  );
}

/** The scene that is open as the game's picture now; another as its first lines. */
function SceneFace({ file, say }: { file: GameFile; say: (words: string | null) => void }) {
  const tx = useTx();
  const scene = useStudio((s) => s.scene);
  const things = useStudio((s) => s.entities.length);
  const step = useStudio((s) => s.step);
  const ref = useRef<HTMLCanvasElement>(null);
  const open = scene === file.path;
  useEffect(() => {
    if (!open) return;
    const from = shownCanvas();
    const pen = ref.current?.getContext("2d");
    say(things === 1 ? tx("1 thing") : tx`${things} things`);
    if (!from || !pen) return;
    const k = Math.min((TW * 2) / from.width, (TH * 2) / from.height);
    pen.imageSmoothingQuality = "high";
    pen.clearRect(0, 0, TW * 2, TH * 2);
    pen.drawImage(from, (TW * 2 - from.width * k) / 2, (TH * 2 - from.height * k) / 2, from.width * k, from.height * k);
  }, [open, step, things, say, tx]);
  return open ? (
    <canvas ref={ref} className={look.scene} width={TW * 2} height={TH * 2} />
  ) : (
    <TextFace file={file} say={say} />
  );
}

/** A script, or a scene that is not open, as its first lines; how many lines it has. */
function TextFace({ file, say }: { file: GameFile; say: (words: string | null) => void }) {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const [text, setText] = useState("");
  useEffect(() => {
    if (!project || file.size > 400_000) return;
    let current = true;
    void call(commands.fsReadText(`${projectFolder(project)}/${file.path}`))
      .then((got) => {
        if (!current) return;
        setText(got.split("\n").slice(0, 4).join("\n"));
        const lines = got.split("\n").length - (got.endsWith("\n") ? 1 : 0);
        say(lines === 1 ? tx("1 line") : tx`${lines} lines`);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [project, file.path, file.changed, file.size, say, tx]);
  return <pre className={look.code}>{text}</pre>;
}

/** The line under the browser: what came in last, and where files can be dropped. */
function Came() {
  const tx = useTx();
  const came = useLibrary((s) => s.came);
  const problem = useLibrary((s) => s.problem);
  return (
    <div className={look.came}>
      {problem ? (
        <span className={look.cameSaid} role="status">
          {problem}
        </span>
      ) : came ? (
        <>
          <Icon name="check" small className={look.cameOk} />
          <span className={look.cameSaid} role="status">
            {came.said}
          </span>
          <button type="button" className={look.undo} onClick={() => void executeAction("studio.assets.undoBringIn")}>
            {tx("Undo")}
          </button>
        </>
      ) : null}
      <span className={kit.grow} />
      <span className={kit.q}>
        <T>Drop files anywhere on the window</T>
      </span>
    </div>
  );
}

const NO_USES: Use[] = [];

const USE_ICON: Record<Use["what"], IconName> = { thing: "thing", clip: "bars", project: "folder", script: "script" };

/** The inspector while a file of the browser is picked. */
export function AssetCard() {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const path = useLibrary((s) => s.picked);
  const file = useLibrary((s) => s.files?.find((f) => f.path === s.picked) ?? null);
  const kind = useLibrary((s) => (s.picked ? (s.kinds[s.picked] ?? null) : null));
  const uses = useLibrary((s) => (s.picked ? s.uses[s.picked] : undefined)) ?? NO_USES;
  const cell = useCell(path ?? "");
  const [open, setOpen] = useState({ sheet: true, uses: true, file: true });
  const [now] = useState(Date.now);
  const costs = useShip((s) => s.costs);
  const [read, setRead] = useState<{ path: string; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    if (!project || !path || !(kind === "picture" || kind === "sheet" || kind === "tileset")) return;
    let current = true;
    void sheet(`${projectFolder(project)}/${path}`).then((got) => current && got && setRead({ path, image: got }));
    return () => {
      current = false;
    };
  }, [project, path, kind]);
  const image = read && read.path === path ? read.image : null;
  const size = image ? { w: image.naturalWidth, h: image.naturalHeight } : null;
  const frames = useMemo(
    () =>
      image && kind === "sheet"
        ? cell
          ? cutCells(image.naturalWidth, image.naturalHeight, cell)
          : gapFrames(image)
        : [],
    [image, kind, cell],
  );
  if (!file || !path) return null;
  const folder = file.folder || tx("the game's folder");
  const counted = kind === "run" ? "out" : shipsOf(path, costs);
  const used = counted && counted !== "out" ? sizeText(counted.used) : "";
  const total = counted && counted !== "out" ? sizeText(counted.total) : "";
  const ships = counted === null ? null : counted === "out" ? tx("not in the export") : tx`${used} of ${total}`;
  const things = uses.filter((u) => u.what === "thing").length;
  const clips = uses.filter((u) => u.what === "clip").length;
  const scripts = new Set(uses.filter((u) => u.what === "script").map((u) => u.file)).size;
  const usesSaid = [
    things ? (things === 1 ? tx("1 thing") : tx`${things} things`) : null,
    clips ? (clips === 1 ? tx("1 clip") : tx`${clips} clips`) : null,
    scripts ? (scripts === 1 ? tx("1 script") : tx`${scripts} scripts`) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const first = frames[0];
  return (
    <div className={studioCss.inspector} data-testid="studio-asset-card">
      <header className={studioCss.head}>
        <span className={studioCss.headLook} aria-hidden>
          {image && <Thumb image={image} cut={first ?? null} />}
        </span>
        <div className={studioCss.headWho}>
          <span className={studioCss.headName}>{file.name}</span>
          <span className={studioCss.where}>
            {[folder, size ? `${size.w} × ${size.h}` : null, sizeText(file.size)].filter(Boolean).join(" · ")}
          </span>
        </div>
        {/* The head's more (make frame 3): the file's own menu, as its row's in the list. */}
        <button
          type="button"
          className={studioCss.headMore}
          aria-label={tx("More")}
          aria-haspopup="menu"
          onClick={(e) => {
            const at = e.currentTarget.getBoundingClientRect();
            fileMenu({ clientX: at.left, clientY: at.bottom + 4, preventDefault() {} }, file.path);
          }}
        >
          <KitIcon name="more" small />
        </button>
      </header>
      {kind === "sheet" && first && image && (
        <section className={studioCss.part} aria-label={tx("Sheet")}>
          <PartHead
            name={tx("Sheet")}
            says={
              cell ? tx`${frames.length} cells, as the scene cuts it` : tx`${frames.length} frames, found by the gaps`
            }
            open={open.sheet}
            onFold={() => setOpen((o) => ({ ...o, sheet: !o.sheet }))}
          />
          {open.sheet && (
            <div className={studioCss.partBody}>
              <div className={clsx(studioCss.kv, look.kvFrames)}>
                <span className={studioCss.kvName}>{tx("Frames")}</span>
                <span className={look.frames}>
                  {frames.slice(0, 8).map((f, i) => (
                    <Thumb key={i} image={image} cut={f} />
                  ))}
                </span>
              </div>
              <div className={studioCss.kv}>
                <span className={studioCss.kvName}>{tx("Cell")}</span>
                <span className={studioCss.kvValue}>
                  <Box label="W">{first.w}</Box>
                  <Box label="H">{first.h}</Box>
                </span>
              </div>
              {size && (
                // As the scene cuts it, or the frames found by the gaps, all on one row.
                <div className={studioCss.kv}>
                  <span className={studioCss.kvName}>{tx("Across")}</span>
                  <span className={studioCss.kvValue}>
                    <Box>{cell ? Math.floor(size.w / cell.w) : frames.length}</Box>
                    <Box label={tx("down")}>{cell ? Math.floor(size.h / cell.h) : 1}</Box>
                  </span>
                </div>
              )}
            </div>
          )}
        </section>
      )}
      {path && <SourceNote path={path} />}
      <section className={studioCss.part} aria-label={tx("Used by")}>
        <PartHead
          name={tx("Used by")}
          says={kind === "run" ? undefined : usesSaid || tx("nothing yet")}
          open={open.uses}
          onFold={() => setOpen((o) => ({ ...o, uses: !o.uses }))}
        />
        {open.uses && (
          <div className={studioCss.partBody}>
            {kind === "run" ? (
              <RunPart path={path} />
            ) : (
              uses.map((u) => (
                <div key={`${u.file}:${u.line}`} className={look.use}>
                  <Icon name={USE_ICON[u.what]} small className={look.placeIcon} />
                  <span className={look.useName}>
                    {u.what === "clip" ? tx`clip ${u.name}` : u.what === "project" ? tx("the project") : u.name}
                  </span>
                  <button
                    type="button"
                    className={look.useAt}
                    onClick={() => void executeAction("studio.why.open", { file: u.file, line: u.line })}
                  >
                    {`${u.file}:${u.line}`}
                  </button>
                </div>
              ))
            )}
            {kind !== "run" && uses.length === 0 && (
              <p className={look.none}>{tx("Nothing in the scenes, the scripts or the project names it.")}</p>
            )}
          </div>
        )}
      </section>
      <section className={studioCss.part} aria-label={tx("File")}>
        <PartHead name={tx("File")} open={open.file} onFold={() => setOpen((o) => ({ ...o, file: !o.file }))} />
        {open.file && (
          <div className={studioCss.partBody}>
            {/* What it adds to the download, as the engine counts the export; its size until it does. */}
            {ships === null ? (
              <div className={studioCss.kv}>
                <span className={studioCss.kvName}>{tx("Size")}</span>
                <span className={clsx(studioCss.kvValue, kit.mn)}>{sizeText(file.size)}</span>
              </div>
            ) : (
              <div className={studioCss.kv}>
                <span className={studioCss.kvName}>{tx("Ships")}</span>
                <span className={clsx(studioCss.kvValue, kit.mn)}>
                  {ships}
                  {kind === "run" && <> · {tx("tests never ship")}</>}
                </span>
              </div>
            )}
            {file.changed !== null && (
              <div className={studioCss.kv}>
                <span className={studioCss.kvName}>{tx("Changed")}</span>
                <span className={clsx(studioCss.kvValue, kit.mn)}>{changedText(file.changed, now)}</span>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function PartHead({ name, says, open, onFold }: { name: string; says?: string; open: boolean; onFold: () => void }) {
  return (
    <div className={studioCss.partHead}>
      <button type="button" className={studioCss.partFold} aria-expanded={open} onClick={onFold}>
        <Icon name={open ? "cd" : "cr"} small className={studioCss.partChevron} />
        {name}
      </button>
      {says && <span className={studioCss.partSum}>{says}</span>}
    </div>
  );
}

function Box({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <span className={look.box}>
      {label && <i>{label}</i>}
      <span>{children}</span>
    </span>
  );
}

/** A picture, or one cell of it, at a whole scale in a small frame. */
function Thumb({
  image,
  cut,
}: {
  image: HTMLImageElement;
  cut: { x: number; y: number; w: number; h: number } | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const c = cut ?? { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight };
  useEffect(() => {
    const pen = ref.current?.getContext("2d");
    if (!pen) return;
    pen.imageSmoothingEnabled = false;
    pen.clearRect(0, 0, c.w, c.h);
    pen.drawImage(image, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
  }, [image, c.x, c.y, c.w, c.h]);
  return <canvas ref={ref} className={look.thumb} width={c.w} height={c.h} />;
}

/** The picture being dragged from the browser: its path, while a drag is under way. */
let dragging: string | null = null;

/** A free name for a new thing of `stem` among the scene's: its own, else with a number. */
function freeThingName(stem: string, names: readonly (string | null)[]): string {
  const taken = new Set(names);
  if (!taken.has(stem)) return stem;
  for (let n = 2; ; n++) if (!taken.has(`${stem}_${n}`)) return `${stem}_${n}`;
}

/**
 * A picture dragged from the assets over the game: drawn under the pointer at the size it
 * will have, the name it will get over it and, under it, the thing it is over and where in the
 * world it would be made; let go, it becomes that thing. `frame` is the picture's element.
 */
export function usePictureDrop(
  frame: RefObject<HTMLDivElement | null>,
  picture: { width: number; height: number } | null,
  view: { x: number; y: number; zoom: number } | null,
  off: boolean,
) {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const entities = useStudio((s) => s.entities);
  const over = usePick((s) => s.hover?.id ?? null);
  const [at, setAt] = useState<{ left: number; top: number; x: number; y: number; scale: number } | null>(null);
  // The dragged picture and the part of it a sprite shows: a sheet's one cell, else all of it.
  const [url, setUrl] = useState<{
    path: string;
    url: string;
    w: number;
    h: number;
    cut: { x: number; y: number; w: number; h: number } | null;
  } | null>(null);
  const where = (e: DragEvent<HTMLDivElement>) => {
    if (!picture || !frame.current) return null;
    const rect = frame.current.getBoundingClientRect();
    const point = displayToGame(rect, picture, e.clientX - rect.left, e.clientY - rect.top);
    if (!point) return null;
    const zoom = view?.zoom ?? 1;
    const world = view
      ? { x: (point.x - picture.width / 2) / zoom + view.x, y: (point.y - picture.height / 2) / zoom + view.y }
      : point;
    return {
      frame: point,
      world,
      left: ((e.clientX - rect.left) / rect.width) * 100,
      top: ((e.clientY - rect.top) / rect.height) * 100,
      scale: (rect.width / picture.width) * zoom,
    };
  };
  const leave = () => {
    setAt(null);
    void hoverAt(null);
  };
  const handlers = {
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes(DRAGGED_PICTURE) || off) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const got = where(e);
      if (!got) return leave();
      const [x, y] = [Math.round(got.world.x), Math.round(got.world.y)];
      if (at && at.x === x && at.y === y) return;
      setAt({ left: got.left, top: got.top, x, y, scale: got.scale });
      void hoverAt(got.frame);
      const path = dragging;
      if (path && project && url?.path !== path)
        void Promise.all([call(commands.fsReadImage(`${projectFolder(project)}/${path}`)), firstCell(path)]).then(
          ([u, cut]) => {
            const image = new Image();
            image.onload = () => setUrl({ path, url: u, w: image.naturalWidth, h: image.naturalHeight, cut });
            image.src = u;
          },
        );
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) leave();
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      const image = e.dataTransfer.getData(DRAGGED_PICTURE);
      const got = where(e);
      leave();
      if (!image || !got || off) return;
      e.preventDefault();
      const cut = url?.path === image ? url.cut : null;
      void executeAction("studio.thing.add", { image, at: got.world, ...(cut ? { cell: cut } : null) });
    },
  };
  const shown = at && dragging && url?.path === dragging ? url : null;
  const under = over ? (entities.find((e) => e.id === over)?.name ?? null) : null;
  const ghost = at ? (
    <>
      {shown && (
        // What the new sprite will show, at its size in the game: a sheet's one cell.
        <span
          className={look.ghost}
          style={{
            left: `${at.left}%`,
            top: `${at.top}%`,
            width: (shown.cut?.w ?? shown.w) * at.scale,
            height: (shown.cut?.h ?? shown.h) * at.scale,
            backgroundImage: `url("${shown.url}")`,
            backgroundSize: `${shown.w * at.scale}px ${shown.h * at.scale}px`,
            backgroundPosition: `${-(shown.cut?.x ?? 0) * at.scale}px ${-(shown.cut?.y ?? 0) * at.scale}px`,
          }}
        />
      )}
      {dragging && (
        <span
          className={clsx(kit.name, look.ghostName)}
          style={{
            left: `${at.left}%`,
            top: `calc(${at.top}% - ${((shown?.cut?.h ?? shown?.h ?? 0) * at.scale) / 2 + 4}px)`,
          }}
        >
          {freeThingName(
            thingStem(dragging),
            entities.map((e) => e.name),
          )}
        </span>
      )}
      <span
        className={clsx(kit.name, kit.nameNear, look.ghostSays)}
        data-testid="studio-drop-says"
        style={{
          left: `${at.left}%`,
          top: `calc(${at.top}% + ${((shown?.cut?.h ?? shown?.h ?? 0) * at.scale) / 2 + 6}px)`,
        }}
      >
        {[tx("a new thing"), under ? tx`on ${under}` : null, `x ${at.x} y ${at.y}`].filter(Boolean).join(" · ")}
      </span>
    </>
  ) : null;
  return { handlers, ghost };
}
