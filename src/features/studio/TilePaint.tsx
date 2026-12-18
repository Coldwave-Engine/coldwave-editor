/**
 * Painting a tilemap, as the frame lays it out: the cells over the game's picture (the
 * brush under the pointer, the stroke before the game has drawn it, the rectangle being
 * dragged and its size, the last stroke named), the words at the picture's foot, the sheet's
 * tiles in the left column with the brush's size, and the map with its stroke in the
 * inspector. Every control runs an action of the registry.
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import clsx from "clsx";
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { showContextMenu, T } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import { spaceHeld } from "./lens";
import { projectPath } from "./model";
import { sceneCount, usePaint, type PaintTool } from "./paint";
import { sheet } from "./sheets";
import { useSource } from "./source";
import { useStudio } from "./store";
import { useThingName } from "./ThingsList";
import {
  BRUSH_SIZES,
  brushCells,
  cellAt,
  cellBox,
  changed,
  columns,
  emptyChar,
  frameToWorld,
  rectCells,
  sheetCut,
  worldBoxOnPicture,
  type Cell,
  type TileMap,
} from "./tiles";
import kit from "@/ui/kit/Kit.module.css";
import paint from "./Paint.module.css";
import studioCss from "./Studio.module.css";
import styles from "./Surface.module.css";

interface Size {
  width: number;
  height: number;
}

/** Where the pointer is on the map: its cell and its point of the world. */
const usePointer = create<{ cell: Cell; x: number; y: number } | null>(() => null);

/** The map's sheet, once it is read. */
function useSheet(): HTMLImageElement | null {
  const project = useStudio((s) => s.project);
  const image = usePaint((s) => s.image);
  const file = project && image ? projectPath(project, image) : null;
  const [read, setRead] = useState<{ file: string; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    if (!file) return;
    let current = true;
    void sheet(file).then((image) => current && image && setRead({ file, image }));
    return () => {
      current = false;
    };
  }, [file]);
  return read && read.file === file ? read.image : null;
}

/** How many cells the sheet is cut into; the legend's length until the sheet is read. */
function sheetCells(map: TileMap, image: HTMLImageElement | null): number {
  return image
    ? Math.floor(image.naturalWidth / map.tile) * Math.floor(image.naturalHeight / map.tileH)
    : map.legend.length;
}

/** The scene's file name, as the project writes it. */
function useSceneName(): string {
  return useStudio((s) => s.scene?.replace(/^.*\//, "") ?? "");
}

/** The cells the next press covers, under the pointer. */
function footprint(map: TileMap, tool: PaintTool, size: number, at: Cell): Cell[] {
  return tool === "brush" ? brushCells(map.lines, at, size) : [at];
}

/** The box around some cells, in world units. */
function cellsBox(map: TileMap, cells: readonly Cell[]) {
  const [a, b] = [
    { col: Math.min(...cells.map((c) => c.col)), row: Math.max(...cells.map((c) => c.row)) },
    { col: Math.max(...cells.map((c) => c.col)), row: Math.min(...cells.map((c) => c.row)) },
  ];
  const [low, high] = [cellBox(map, a), cellBox(map, b)];
  return { x: low.x, y: low.y, w: high.x + high.w - low.x, h: high.y + high.h - low.y };
}

/** Overlay pixels per frame unit: letters and cell edges stay sharp when the picture is shown large. */
const SHARP = 2;

/**
 * What painting adds to the picture: the brush under the pointer, the cells of this stroke
 * before the game has drawn them, the rectangle being dragged, and the game's own marks as
 * their letters. It takes the pointer while it is there: a press paints, it does not pick.
 */
export function TileCells({ picture }: { picture: Size }) {
  const tx = useTx();
  const map = usePaint((s) => s.map);
  const view = usePaint((s) => s.view);
  const fresh = usePaint((s) => s.fresh);
  const rect = usePaint((s) => s.rect);
  const tool = usePaint((s) => s.tool);
  const size = usePaint((s) => s.size);
  const char = usePaint((s) => s.char);
  const stroking = usePaint((s) => s.before !== null);
  const last = usePaint((s) => s.last);
  const image = useSheet();
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = usePointer((s) => s?.cell ?? null);
  const pressed = useRef<{ erase: boolean; cell: string } | null>(null);
  useEffect(() => () => usePointer.setState(null, true), []);

  // The cells the brush would write now: under the pointer, or the rectangle being dragged.
  const ghost = useMemo(() => {
    if (!map || tool === "erase" || tool === "fill") return [];
    if (rect) return rectCells(rect.a, rect.b);
    return !stroking && over ? footprint(map, tool, size, over) : [];
  }, [map, tool, rect, stroking, over, size]);

  useEffect(() => {
    const el = canvas.current;
    const pen = el?.getContext("2d");
    if (!el || !pen || !map) return;
    pen.setTransform(SHARP, 0, 0, SHARP, 0, 0);
    pen.clearRect(0, 0, picture.width, picture.height);
    pen.imageSmoothingEnabled = false;
    const zoom = view?.zoom ?? 1;
    const empty = emptyChar(map.legend);
    const look = getComputedStyle(el);
    // A cell's box in the picture's own pixels, y down.
    const place = (cell: Cell) => {
      const box = cellBox(map, cell);
      const x = view ? (box.x - view.x) * zoom + picture.width / 2 : box.x;
      const y = view ? (box.y - view.y) * zoom + picture.height / 2 : box.y;
      return { x, y: picture.height - y - box.h * zoom, w: box.w * zoom, h: box.h * zoom };
    };
    const tileAt = (cell: Cell, written: string) => {
      const index = map.legend.indexOf(written);
      if (index < 0 || !image) return false;
      const at = place(cell);
      const cut = sheetCut(index, image.naturalWidth, map.tile, map.tileH);
      pen.drawImage(image, cut.x, cut.y, map.tile, map.tileH, at.x, at.y, at.w, at.h);
      return true;
    };
    for (const [key, written] of Object.entries(fresh)) {
      const [col, row] = key.split(",").map(Number) as [number, number];
      // An emptied cell waits for the game's own picture: nothing of ours would be what lies behind.
      tileAt({ col, row }, written);
    }
    // The tile the next press writes, faint, where it would go.
    pen.globalAlpha = 0.85;
    for (const cell of ghost) if (!tileAt(cell, char)) drawMark(pen, look, place(cell), char);
    pen.globalAlpha = 1;
    // The game's own marks, where the picture shows them.
    const from = frameToWorld(0, 0, view, picture);
    const to = frameToWorld(picture.width, picture.height, view, picture);
    const first = cellAt(map, Math.max(from.x, map.x), Math.max(from.y, map.y));
    if (!first) return;
    const wide = Math.ceil((to.x - from.x) / map.tile) + 1;
    const high = Math.ceil((to.y - from.y) / map.tileH) + 1;
    for (let row = Math.max(0, first.row - high); row <= first.row; row++) {
      const line = map.lines[row]!;
      for (let col = first.col; col < Math.min(line.length, first.col + wide); col++) {
        const written = line[col]!;
        if (written === empty || written === " " || map.legend.includes(written)) continue;
        drawMark(pen, look, place({ col, row }), written);
      }
    }
  }, [map, view, fresh, image, ghost, char, picture]);

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) / box.width) * picture.width,
      y: (1 - (e.clientY - box.top) / box.height) * picture.height,
    };
  };
  const cellOf = (at: { x: number; y: number }) => {
    if (!map) return null;
    const world = frameToWorld(at.x, at.y, view, picture);
    return { cell: cellAt(map, world.x, world.y), world };
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    // The middle button and Space held move the view, here as anywhere on the game.
    if (e.button === 1 || spaceHeld()) return;
    e.stopPropagation();
    if (e.button !== 0 && e.button !== 2) return;
    const at = point(e);
    if (e.altKey) {
      void executeAction("studio.tiles.press", { phase: "down", ...at, alt: true });
      return;
    }
    const cell = cellOf(at)?.cell;
    pressed.current = { erase: e.button === 2, cell: cell ? `${cell.col},${cell.row}` : "" };
    e.currentTarget.setPointerCapture(e.pointerId);
    void executeAction("studio.tiles.press", { phase: "down", ...at, erase: e.button === 2 });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const at = point(e);
    const found = cellOf(at);
    const cell = found?.cell ?? null;
    const now = usePointer.getState();
    if (!cell || !found) {
      if (now) usePointer.setState(null, true);
    } else {
      const [x, y] = [Math.round(found.world.x), Math.round(found.world.y)];
      if (now?.cell.col !== cell.col || now.cell.row !== cell.row || now.x !== x || now.y !== y)
        usePointer.setState({ cell, x, y }, true);
    }
    const press = pressed.current;
    const key = cell ? `${cell.col},${cell.row}` : "";
    // A stroke is told about cells, not about every pixel the pointer crosses.
    if (!press || !cell || press.cell === key) return;
    press.cell = key;
    void executeAction("studio.tiles.press", { phase: "move", ...at, erase: press.erase });
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!pressed.current) return;
    pressed.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    void executeAction("studio.tiles.press", { phase: "up", ...point(e) });
  };

  const onPicture = (box: { x: number; y: number; w: number; h: number }) => worldBoxOnPicture(box, view, picture);
  const outline = useMemo(() => {
    if (!map) return null;
    if (rect) return onPicture(cellsBox(map, rectCells(rect.a, rect.b)));
    return over && !stroking ? onPicture(cellsBox(map, footprint(map, tool, size, over))) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, rect, over, stroking, tool, size, view, picture]);
  // The rectangle's size rides at its right, its foot on the rectangle's.
  const across =
    rect && map ? { cols: Math.abs(rect.b.col - rect.a.col) + 1, rows: Math.abs(rect.b.row - rect.a.row) + 1 } : null;
  // The last stroke is named where it begins, until the next one or until the map changes another way.
  const lastBox =
    map && last && !stroking && !rect
      ? onPicture(
          cellsBox(map, [
            { col: last.first, row: last.rows[0]! },
            { col: last.last, row: last.rows.at(-1)! },
          ]),
        )
      : null;

  return (
    <div
      className={styles.paint}
      data-testid="studio-paint"
      data-tool={tool}
      data-cell={over ? `${over.col},${over.row}` : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={() => !pressed.current && usePointer.setState(null, true)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <canvas
        ref={canvas}
        className={styles.paintCells}
        width={picture.width * SHARP}
        height={picture.height * SHARP}
        data-fresh={Object.keys(fresh).length}
      />
      {outline && (
        <span
          className={clsx(styles.paintCell, tool === "fill" && !rect && paint.cellDashed)}
          data-testid="studio-paint-brush"
          style={{
            left: `${outline.left}%`,
            top: `${outline.top}%`,
            width: `${outline.width}%`,
            height: `${outline.height}%`,
          }}
        />
      )}
      {outline && across && map && (
        <span
          className={paint.size}
          data-testid="studio-paint-size"
          style={{ left: `calc(${outline.left + outline.width}% + 6px)`, top: `${outline.top + outline.height}%` }}
        >
          {`${across.cols} × ${across.rows} `}
          {tx("tiles")}
          {` · ${across.cols * map.tile} × ${across.rows * map.tileH}`}
        </span>
      )}
      {lastBox && last && (
        <span
          className={clsx(kit.name, kit.nameNear, paint.last)}
          data-testid="studio-paint-last"
          style={{ left: `${lastBox.left}%`, top: `calc(${lastBox.top}% - 4px)` }}
        >
          {last.tiles === 1 ? tx("your last stroke · 1 tile") : tx`your last stroke · ${last.tiles} tiles`}
        </span>
      )}
    </div>
  );
}

/** A mark of the game's own (a letter the legend does not draw), as a letter on the stage. */
function drawMark(
  pen: CanvasRenderingContext2D,
  look: CSSStyleDeclaration,
  at: { x: number; y: number; w: number; h: number },
  char: string,
) {
  pen.font = `${Math.max(6, Math.min(at.w, at.h) * 0.7)}px ${look.fontFamily}`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillStyle = look.getPropertyValue("--stage") || "black";
  pen.fillRect(at.x + 1, at.y + 1, at.w - 2, at.h - 2);
  pen.fillStyle = look.getPropertyValue("--stage-fg") || "white";
  pen.fillText(char, at.x + at.w / 2, at.y + at.h / 2 + 0.5);
}

/**
 * At the picture's foot while painting: which map, and the two keys that matter (Alt picks,
 * Esc leaves) on the left; on the right, the cell under the pointer and its point of the world.
 */
export function PaintTags() {
  const tx = useTx();
  const entity = usePaint((s) => s.entity);
  const name = useThingName();
  const at = usePointer();
  if (!entity) return null;
  return (
    <>
      <div className={clsx(kit.tag, paint.tagLeft)} data-over-picture="" data-testid="studio-paint-tag">
        <span className={paint.tagName}>{tx`Painting ${name(entity)}`}</span>
        <span className={kit.kbd}>Alt</span>
        <span className={kit.q}>
          <T>picks a tile</T>
        </span>
        <span className={kit.kbd}>Esc</span>
        <span className={kit.q}>
          <T>leaves</T>
        </span>
      </div>
      {at && (
        <div className={clsx(kit.tag, paint.tagRight)} data-over-picture="" data-testid="studio-paint-at">
          <span className={kit.mn}>{tx`col ${at.cell.col} row ${at.cell.row} · x ${at.x} y ${at.y}`}</span>
        </div>
      )}
    </>
  );
}

/** A cell of the sheet, as the game cuts it. */
function TilePicture({
  image,
  index,
  tile,
  tileH,
  className,
}: {
  image: HTMLImageElement;
  index: number;
  tile: number;
  tileH: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const pen = ref.current?.getContext("2d");
    if (!pen) return;
    const cut = sheetCut(index, image.naturalWidth, tile, tileH);
    pen.clearRect(0, 0, tile, tileH);
    pen.drawImage(image, cut.x, cut.y, tile, tileH, 0, 0, tile, tileH);
  }, [image, index, tile, tileH]);
  return <canvas ref={ref} className={className} width={tile} height={tileH} aria-hidden />;
}

/** What the picked character is: its name and what it does, in words. */
function useTileWords(): { name: string; says: string } | null {
  const tx = useTx();
  const map = usePaint((s) => s.map);
  const char = usePaint((s) => s.char);
  const solid = usePaint((s) => s.solid);
  const oneWay = usePaint((s) => s.oneWay);
  const entity = usePaint((s) => s.entity);
  const image = usePaint((s) => s.image);
  const others = usePaint((s) => s.others);
  const scene = useStudio((s) => s.scene?.replace(/^.*\//, "").replace(/\.toml$/, "") ?? "");
  if (!map || !entity || !char) return null;
  const index = map.legend.indexOf(char);
  const body = solid.includes(char) ? tx("solid") : oneWay.includes(char) ? tx("one-way") : tx("no body");
  // Counted over the whole scene, every map cut from the same sheet.
  const cells = sceneCount(map, image, others, char);
  // Not the "{route} in {took}" sentence the catalog has: words in this place, in this order.
  const count = `${cells} ${tx("in")} ${scene}`;
  return index >= 0
    ? { name: tx`Tile ${index + 1}`, says: `${char} · ${body} · ${count}` }
    : { name: tx`Mark ${char}`, says: `${char} · ${tx("not a tile")} · ${count}` };
}

/**
 * The left column's lower pane while painting: the sheet, the tile in hand with what it is
 * and how often the map has it, the brush's size, every tile of the sheet and the game's own
 * marks, and the key that picks from the picture.
 */
export function TilesPane() {
  const tx = useTx();
  const map = usePaint((s) => s.map);
  const sheetName = usePaint((s) => s.image);
  const char = usePaint((s) => s.char);
  const size = usePaint((s) => s.size);
  const problem = usePaint((s) => s.problem);
  const image = useSheet();
  const words = useTileWords();
  if (!map) return null;
  const cells = sheetCells(map, image);
  const picked = map.legend.indexOf(char);
  return (
    <div className={paint.pane} role="region" aria-label={tx("Tiles")} data-testid="studio-tiles">
      <div className={kit.head}>
        <span className={kit.title}>
          <T>Tiles</T>
        </span>
        <span className={paint.sheetName}>{sheetName}</span>
        <span className={kit.grow} />
        <span className={clsx(kit.count, paint.count)}>{cells}</span>
      </div>
      <div className={paint.pick} data-testid="studio-tiles-picked">
        <span className={paint.pickLook}>
          {image && picked >= 0 ? (
            <TilePicture image={image} index={picked} tile={map.tile} tileH={map.tileH} className={paint.pickPicture} />
          ) : (
            <span className={paint.pickChar}>{char}</span>
          )}
        </span>
        {words && (
          <span className={paint.pickWords}>
            <b className={kit.b}>{words.name}</b>
            <span className={clsx(kit.mn, kit.q, paint.pickSays)} data-testid="studio-tiles-says">
              {words.says}
            </span>
          </span>
        )}
      </div>
      <div className={paint.brush}>
        <span className={kit.q}>
          <T>Brush</T>
        </span>
        <span className={clsx(kit.modes, paint.seg)} role="group" aria-label={tx("Brush size in tiles")}>
          {BRUSH_SIZES.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={size === n}
              title={n === 1 ? tx("Brush of 1 tile  [ ]") : tx`${n} by ${n}`}
              onClick={() => void executeAction("studio.tiles.size", { size: n })}
            >
              {n}
            </button>
          ))}
        </span>
        <span className={kit.q}>
          <T>tiles across</T>
        </span>
      </div>
      <div className={paint.palette} role="listbox" aria-label={tx`The tiles of ${sheetName}`}>
        {Array.from({ length: cells }, (_, index) => {
          const written = map.legend[index] ?? "";
          return (
            <button
              key={index}
              type="button"
              role="option"
              className={paint.cell}
              aria-selected={written !== "" && written === char}
              aria-label={written ? tx`Tile ${written}` : tx("Tile with no character yet")}
              title={written ? tx`Tile ${index + 1}  ${written}` : tx`Tile ${index + 1}, no character yet`}
              data-tile={index}
              onClick={() => void executeAction("studio.tiles.pick", { index })}
            >
              {image && <TilePicture image={image} index={index} tile={map.tile} tileH={map.tileH} />}
            </button>
          );
        })}
      </div>
      {problem ? (
        <p className={paint.note} role="status">
          {problem}
        </p>
      ) : (
        <p className={paint.note}>
          <span className={kit.kbd}>Alt</span> <T>picks a tile from the picture</T>
        </p>
      )}
    </div>
  );
}

const TOOL_NAMES: Record<PaintTool, string> = { brush: "Brush", erase: "Erase", fill: "Fill", rect: "Rectangle" };
const TOOL_ACTIONS: Record<PaintTool, string> = {
  brush: "studio.tiles.brush",
  erase: "studio.tiles.erase",
  fill: "studio.tiles.fill",
  rect: "studio.tiles.rectangle",
};

/** One row of the card: its name, and what it holds. */
function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={studioCss.kv}>
      <span className={studioCss.kvName}>{name}</span>
      <span className={studioCss.kvValue}>{children}</span>
    </div>
  );
}

/** A value as the inspector's fields show one, to read: in the values' face, with its label inside. */
function Value({ label, children, wide }: { label?: string; children: ReactNode; wide?: boolean }) {
  return (
    <span className={clsx(paint.value, wide && paint.valueWide)}>
      {label && <i className={paint.valueLabel}>{label}</i>}
      <span className={paint.valueText}>{children}</span>
    </span>
  );
}

/** A part's head in the card: its name, and a summary at the end. */
function Head({ name, says, open, onFold }: { name: string; says?: string; open: boolean; onFold: () => void }) {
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

/**
 * The inspector while a map is painted: the map (its sheet, legend and size), its collider,
 * the stroke under way (or what the next press does), and the last stroke.
 */
export function PaintInspector() {
  const tx = useTx();
  const entity = usePaint((s) => s.entity);
  const map = usePaint((s) => s.map);
  const sheetName = usePaint((s) => s.image);
  const solid = usePaint((s) => s.solid);
  const oneWay = usePaint((s) => s.oneWay);
  const tool = usePaint((s) => s.tool);
  const size = usePaint((s) => s.size);
  const char = usePaint((s) => s.char);
  const before = usePaint((s) => s.before);
  const rect = usePaint((s) => s.rect);
  const last = usePaint((s) => s.last);
  const rowsAt = usePaint((s) => s.rowsAt);
  const collider = useStudio((s) => s.values.some((c) => c.component === "TileCollider"));
  const scene = useSceneName();
  const source = useSource();
  const name = useThingName();
  const image = useSheet();
  const words = useTileWords();
  const [open, setOpen] = useState({ map: true, collider: true, stroke: true, last: false });
  const fold = (part: keyof typeof open) => () => setOpen((was) => ({ ...was, [part]: !was[part] }));
  if (!entity || !map) return null;
  const empty = emptyChar(map.legend);
  const lineOf = (row: number) => (rowsAt === null ? null : rowsAt + row + 1);
  const writes = (rows: readonly number[]) => {
    const [a, b] = [lineOf(rows[0]!), lineOf(rows.at(-1)!)];
    if (a === null || b === null) return null;
    return a === b ? tx`line ${a} of ${scene}` : tx`lines ${a} to ${b} of ${scene}`;
  };
  // The stroke under way: what it has written so far, or the rectangle it will write.
  const now = before ? changed(before, map.lines, empty) : null;
  const span = rect
    ? {
        from: { col: Math.min(rect.a.col, rect.b.col), row: Math.min(rect.a.row, rect.b.row) },
        to: { col: Math.max(rect.a.col, rect.b.col), row: Math.max(rect.a.row, rect.b.row) },
      }
    : null;
  const toolMenu = (e: MouseEvent<HTMLButtonElement>) => {
    const at = e.currentTarget.getBoundingClientRect();
    showContextMenu(
      { x: at.left, y: at.bottom + 4 },
      (Object.keys(TOOL_ACTIONS) as PaintTool[]).map((id) => ({ kind: "action" as const, action: TOOL_ACTIONS[id] })),
    );
  };
  const sheetCount = sheetCells(map, image);
  const lastSays = last
    ? [
        tx(TOOL_NAMES[last.tool]).toLowerCase(),
        last.tiles === 1 ? tx("1 tile") : tx`${last.tiles} tiles`,
        lineOf(last.rows[0]!) !== null ? `${scene}:${lineOf(last.rows[0]!)}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : tx("none yet");
  return (
    <div className={studioCss.inspector} data-testid="studio-paint-card">
      <header className={studioCss.head}>
        <span className={studioCss.headLook} aria-hidden>
          {image && map.legend.length > 0 && (
            <TilePicture image={image} index={0} tile={map.tile} tileH={map.tileH} className={paint.headPicture} />
          )}
        </span>
        <div className={studioCss.headWho}>
          <span className={studioCss.headName}>{name(entity)}</span>
          <span className={studioCss.where}>
            <T>tiles</T>
            {source && (
              <>
                {" · "}
                <button
                  type="button"
                  className={studioCss.whereLine}
                  title={tx("Show in Code")}
                  onClick={() => void executeAction("studio.thing.openSource")}
                >
                  {source.name}:{source.line + 1}
                </button>
              </>
            )}
          </span>
        </div>
        {/* The head's more, as every thing's head has it (make frame 2): the tile map is a thing. */}
        <button
          type="button"
          className={studioCss.headMore}
          aria-label={tx("More")}
          aria-haspopup="menu"
          onClick={(e) => {
            const at = e.currentTarget.getBoundingClientRect();
            showContextMenu({ x: at.left, y: at.bottom + 4 }, [
              { kind: "action", action: "studio.view.frame" },
              { kind: "action", action: "studio.thing.openSource", label: tx("Show in Code") },
              { kind: "action", action: "studio.why.thing", label: tx("Why?") },
              { kind: "separator" },
              { kind: "action", action: "studio.thing.duplicate" },
              { kind: "action", action: "studio.thing.delete" },
            ]);
          }}
        >
          <Icon name="more" small />
        </button>
      </header>

      <section className={studioCss.part} aria-label={tx("Tilemap")}>
        <Head name={tx("Tilemap")} open={open.map} onFold={fold("map")} />
        {open.map && (
          <div className={studioCss.partBody}>
            <div className={clsx(studioCss.kv, paint.kvTall)}>
              <span className={studioCss.kvName}>
                <T>Image</T>
              </span>
              <span className={paint.image}>
                {image && (
                  <TilePicture
                    image={image}
                    index={0}
                    tile={map.tile}
                    tileH={map.tileH}
                    className={paint.imagePicture}
                  />
                )}
                <span className={paint.imageWords}>
                  <span className={paint.imageName}>{sheetName}</span>
                  <span className={clsx(kit.mn, kit.q)}>
                    {`${sheetCount} `}
                    {tx("tiles")}
                    {` · ${map.tile} × ${map.tileH}`}
                  </span>
                </span>
              </span>
            </div>
            <Row name={tx("Legend")}>
              <Value wide>{map.legend}</Value>
            </Row>
            <Row name={tx("Size")}>
              <Value label="W">{columns(map.lines)}</Value>
              <Value label="H">{map.lines.length}</Value>
              <span className={kit.q}>
                <T>tiles</T>
              </span>
            </Row>
          </div>
        )}
      </section>

      {collider && (
        <section className={studioCss.part} aria-label={tx("Collider")}>
          <Head name={tx("Collider")} open={open.collider} onFold={fold("collider")} />
          {open.collider && (
            <div className={studioCss.partBody}>
              <Row name={tx("Solid")}>
                <Value wide>{[...solid].join(" ")}</Value>
              </Row>
              <Row name={tx("One-way")}>
                <Value wide>{[...oneWay].join(" ")}</Value>
              </Row>
            </div>
          )}
        </section>
      )}

      <section className={studioCss.part} aria-label={tx("This stroke")} data-testid="studio-paint-stroke">
        <Head
          name={tx("This stroke")}
          says={before ? tx("written when you let go") : tx("press and drag in the picture")}
          open={open.stroke}
          onFold={fold("stroke")}
        />
        {open.stroke && (
          <div className={studioCss.partBody}>
            <Row name={tx("Tool")}>
              <button type="button" className={paint.select} aria-haspopup="menu" onClick={toolMenu}>
                <span>{tx(TOOL_NAMES[tool])}</span>
                <Icon name="cd" small />
              </button>
            </Row>
            {span && map ? (
              <>
                <Row name={tx("Tiles")}>
                  <Value label={tx("from")}>{`${span.from.col}, ${span.from.row}`}</Value>
                  <Value label={tx("to")}>{`${span.to.col}, ${span.to.row}`}</Value>
                </Row>
                <Row name={tx("Size")}>
                  <Value>{`${span.to.col - span.from.col + 1} × ${span.to.row - span.from.row + 1}`}</Value>
                  <Value label="px">
                    {`${(span.to.col - span.from.col + 1) * map.tile} × ${(span.to.row - span.from.row + 1) * map.tileH}`}
                  </Value>
                </Row>
                {writes([span.from.row, span.to.row]) && (
                  <Row name={tx("Writes")}>
                    <span className={kit.mn}>{writes([span.from.row, span.to.row])}</span>
                  </Row>
                )}
              </>
            ) : now ? (
              <>
                <Row name={tx("Tiles")}>
                  <Value>{now.tiles}</Value>
                </Row>
                {writes(now.rows) && (
                  <Row name={tx("Writes")}>
                    <span className={kit.mn}>{writes(now.rows)}</span>
                  </Row>
                )}
              </>
            ) : (
              <>
                <Row name={tx("Tile")}>
                  <Value wide>
                    {tool === "erase" ? tx("nothing: erasing") : words ? `${char}  ${words.name}` : char}
                  </Value>
                </Row>
                <Row name={tx("Brush")}>
                  <Value>{tool === "brush" ? `${size} × ${size}` : "1 × 1"}</Value>
                  <span className={kit.q}>
                    <T>tiles</T>
                  </span>
                </Row>
              </>
            )}
          </div>
        )}
      </section>

      <section className={studioCss.part} aria-label={tx("Last stroke")} data-testid="studio-paint-laststroke">
        <Head name={tx("Last stroke")} says={lastSays} open={open.last} onFold={fold("last")} />
        {open.last && last && (
          <div className={studioCss.partBody}>
            <Row name={tx("Tool")}>
              <span>{tx(TOOL_NAMES[last.tool])}</span>
            </Row>
            <Row name={tx("Tiles")}>
              <Value>{last.tiles}</Value>
            </Row>
            {writes(last.rows) && (
              <Row name={tx("Wrote")}>
                <span className={kit.mn}>{writes(last.rows)}</span>
              </Row>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** How many cells of a row the dock line shows about a stroke. */
const LINE_CELLS = 24;

/**
 * The number of the painter's last stroke while it paints, else 0: while there is one, its
 * line of the scene stands in the dock line in place of what just happened.
 */
export function useStrokeShown(): number {
  return usePaint((s) => (s.entity ? (s.last?.number ?? 0) : 0));
}

/**
 * What a stroke wrote, in the dock line: the file and line of its top row, that row as the
 * file has it now with the cells it changed in bold, and that it was one step to undo.
 */
export function StrokeLine() {
  const tx = useTx();
  const last = usePaint((s) => s.last);
  const rowsAt = usePaint((s) => s.rowsAt);
  const scene = useStudio((s) => s.scene);
  if (!last) return null;
  const line = rowsAt === null ? null : rowsAt + last.rows[0]! + 1;
  const from = Math.max(0, Math.min(last.first - 8, last.now.length - LINE_CELLS));
  const cells = [...last.now.slice(from, from + LINE_CELLS)];
  return (
    <span className={paint.wrote} data-testid="studio-paint-wrote">
      {line !== null && scene && (
        <button
          type="button"
          className={paint.wroteAt}
          onClick={() => void executeAction("studio.why.open", { file: scene, line })}
        >
          {`${scene.replace(/^.*\//, "")}:${line}`}
        </button>
      )}
      <span className={paint.wroteRow}>
        {cells.map((cell, i) =>
          cell !== (last.was[from + i] ?? cell) ? <b key={i}>{cell}</b> : <span key={i}>{cell}</span>,
        )}
      </span>
      <span className={clsx(kit.q, paint.wroteSaid)}>
        {last.rows.length === 1 ? tx("one line written") : tx`${last.rows.length} lines written`}
        {" · "}
        {tx("one undo step")}
      </span>
    </span>
  );
}
