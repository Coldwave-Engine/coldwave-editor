/**
 * Changing the picked things by hand in the picture: moving them, turning them, sizing them.
 * One change is one gesture: it begins from the things as they are, follows the hand, and
 * ends kept (written to the scene like any value set by hand, one undo step a field) or
 * dropped (everything as it was). All picked things change together.
 */
import { create } from "zustand";
import { call, commands, type EngineComponentValues, type EngineValue } from "@/platform/ipc";
import { measured, useLens } from "./lens";
import { snapped } from "./model";
import { lastShown } from "./frames";
import { is3D } from "./space";
import { boxesOf, picked, setFields, useStudio, type FieldWrite } from "./store";
import { edgesOf, magnet, snapCell, useEye, type Edges } from "./switches";
import { noteTweak } from "./tweaks";

export type Tool = "move" | "rotate" | "scale";
/**
 * What a press and a drag on the picture do: pick and draw a band only, change the picked
 * thing, measure between two points (Measure), ask what is drawn at the pixel pressed (Why?),
 * move the view (Pan), or, in a 3D game whose engine draws from an eye, go round it (Orbit).
 */
export type Hand = "select" | "why" | Tool | "measure" | "pan" | "orbit";

interface ToolState {
  /** What the handles on the picked thing do. */
  tool: Hand;
  /** A change that follows the pointer without a button held (G, S): which. */
  following: Tool | null;
  /** A change is under way: what floats beside the thing steps aside until it ends. */
  busy: boolean;
  /** How many changes have ended: what is placed beside the thing is placed again. */
  ended: number;
}

export const useTool = create<ToolState>(() => ({ tool: "move", following: null, busy: false, ended: 0 }));

/** How far a change has gone: a move in frame units (y up), a size as factors, a turn in degrees. */
export type How =
  | { kind: "move"; dx: number; dy: number }
  | { kind: "scale"; fx: number; fy: number }
  | { kind: "rotate"; degrees: number };

type Num = Extract<EngineValue, { kind: "int" | "number" }>;
interface Start {
  entity: string;
  component: string;
  field: string;
  value: Num;
}

/** Turns snap to this many degrees. */
export const TURN_SNAP = 15;

const FIELDS: Record<Tool, [component: string, field: string][]> = {
  move: [
    ["Transform", "x"],
    ["Transform", "y"],
  ],
  // A thing is as large as its rectangle or its sprite says; nothing else scales it.
  scale: [
    ["Rect", "w"],
    ["Rect", "h"],
    ["Sprite", "w"],
    ["Sprite", "h"],
  ],
  rotate: [["Rotation", "angle"]],
};

function starts(entity: string, values: EngineComponentValues[], tool: Tool): Start[] {
  const out: Start[] = [];
  for (const [component, field] of FIELDS[tool]) {
    const value = values.find((c) => c.component === component)?.fields.find((f) => f.name === field)?.value;
    if (value && (value.kind === "int" || value.kind === "number") && value.value !== null) {
      out.push({ entity, component, field, value });
    }
  }
  // A sprite drawn at its picture's own size (0) has no size of its own to change.
  return tool === "scale" ? out.filter((s) => s.value.value !== 0) : out;
}

/** The value a field has when the change has gone `how` far. Pure: tested by itself. */
export function changed(start: Num, field: string, how: How, zoom: number, unit: number | null): Num {
  const from = start.value ?? 0;
  let to = from;
  if (how.kind === "move") to = from + (field === "x" ? how.dx : how.dy) / zoom;
  else if (how.kind === "scale") to = Math.max(unit ?? 1, Math.abs(from * (field === "w" ? how.fx : how.fy)));
  else to = from + how.degrees;
  if (unit !== null) to = snapped(to, how.kind === "rotate" ? TURN_SNAP : unit);
  if (how.kind === "scale" && to <= 0) to = unit ?? 1;
  return start.kind === "int" ? { kind: "int", value: Math.round(to) } : { kind: "number", value: +to.toFixed(4) };
}

/**
 * How much a thing grows along each of its own sides when a corner of the box it is drawn
 * in, `corner` from the box's middle, is pulled by `by` (both on the screen). The engine's
 * box stands upright around a turned thing, so the corner and the pull are read along the
 * thing's own sides (`turn` degrees anticlockwise). A corner on the middle of a side (a
 * square on its point) sizes the other side only. Pure: tested by itself.
 */
export function grownBy(corner: [number, number], by: [number, number], turn: number): { fx: number; fy: number } {
  const a = (-turn * Math.PI) / 180;
  const own = ([x, y]: [number, number]): [number, number] => [
    x * Math.cos(a) + y * Math.sin(a),
    y * Math.cos(a) - x * Math.sin(a),
  ];
  const [[cx, cy], [ax, ay]] = [own(corner), own(by)];
  const grown = (from: number, more: number) => (Math.abs(from) < 1 ? 1 : Math.max(0.02, (from + more) / from));
  return { fx: grown(cx, ax), fy: grown(cy, ay) };
}

interface Gesture {
  tool: Tool;
  ready: Promise<Start[]>;
  /** The picked things' box in world units as the change began, for Snap to the tiles. */
  edges: Promise<Edges | null>;
  /** The last place the hand asked for, written when the write before it is done. */
  wanted: FieldWrite[] | null;
  last: FieldWrite[];
  /** The fields written so far, which are written again even when back at their start. */
  touched: Set<string>;
  writing: Promise<unknown>;
}

let gesture: Gesture | null = null;

/** Begins a change of every picked thing. Null when none of them has what `tool` changes. */
export function beginChange(tool: Tool): void {
  // A change by hand in the picture is along x and y: in a 3D game it would move the wrong way.
  if (gesture || is3D(useStudio.getState().components)) return;
  const ids = picked();
  const ready = Promise.all(
    ids.map((id) =>
      call(commands.engineEntity(id)).then(
        (values) => starts(id, values, tool),
        () => [],
      ),
    ),
  ).then((all) => all.flat());
  const { picture } = useStudio.getState();
  const edges =
    tool === "move" && snapCell()
      ? boxesOf(ids).then(
          (boxes) => edgesOf(boxes, lastShown()?.view ?? null, picture?.width ?? 0, picture?.height ?? 0),
          () => null,
        )
      : Promise.resolve(null);
  gesture = { tool, ready, edges, wanted: null, last: [], touched: new Set(), writing: Promise.resolve() };
  useTool.setState({ busy: true });
}

async function pump(g: Gesture) {
  while (g.wanted) {
    const writes = g.wanted;
    g.wanted = null;
    g.last = writes;
    // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
    await setFields(writes);
  }
}

/**
 * The change has gone `how` far. With the eye's Snap to the tiles on and the game's tiles, a
 * move whose edge comes within 3 of a tile's edge goes to it, and a turn goes by 15° (`fine`:
 * by 1°). There is no other snapping: the frame has no key for it.
 */
export function changeTo(how: How, fine = false): void {
  const g = gesture;
  if (!g || how.kind !== g.tool) return;
  const { view, unit } = useStudio.getState();
  const cell = snapCell();
  void Promise.all([g.ready, g.edges]).then(([from, edges]) => {
    const idle = g.wanted === null;
    if (how.kind === "move" && cell && edges) {
      const zoom = view?.zoom ?? 1;
      let [dx, dy] = [how.dx / zoom, how.dy / zoom];
      const gx = magnet([edges.left + dx, edges.right + dx], cell.x, cell.w);
      const gy = magnet([edges.bottom + dy, edges.top + dy], cell.y, cell.h);
      if (gx) dx += gx.by;
      if (gy) dy += gy.by;
      how = { kind: "move", dx: dx * zoom, dy: dy * zoom };
      useEye.setState({ guide: gx || gy ? { x: gx?.at ?? null, y: gy?.at ?? null } : null });
    }
    // A turn with Snap on goes by 15°; Shift held turns it by 1°.
    const turnSnap = how.kind === "rotate" && cell !== null && !fine;
    // Only what the change has touched is written: a move along x leaves y alone.
    const wanted = from.flatMap((s) => {
      const value = changed(s.value, s.field, how, view?.zoom ?? 1, turnSnap ? unit : null);
      const key = `${s.entity} ${s.component}.${s.field}`;
      if (value.value === s.value.value && !g.touched.has(key)) return [];
      g.touched.add(key);
      return [{ entity: s.entity, component: s.component, field: s.field, value }];
    });
    // Nothing of these things changes this way: nothing is written.
    if (!wanted.length) return;
    g.wanted = wanted;
    if (idle) g.writing = g.writing.then(() => pump(g));
  });
}

/**
 * Ends the change. Kept: each field that changed is written to the scene and is a step to
 * undo. Dropped: everything is as it was before the change began.
 */
export async function endChange(keep: boolean): Promise<void> {
  const g = gesture;
  if (!g) return;
  gesture = null;
  const from = await g.ready;
  await g.writing;
  await pump(g);
  if (!keep && g.touched.size) {
    await setFields(from.filter((s) => g.touched.has(`${s.entity} ${s.component}.${s.field}`)));
  }
  useTool.setState((s) => ({ following: null, busy: false, ended: s.ended + 1 }));
  useEye.setState({ guide: null });
  if (!keep) return;
  for (const w of g.last) {
    const before = from.find((s) => s.entity === w.entity && s.component === w.component && s.field === w.field);
    if (!before || before.value.value === w.value.value) continue;
    noteTweak(w.component, w.field, w.value, before.value, w.entity);
  }
}

/** Where the pointer was last seen, in the window. */
let pointer = { x: 0, y: 0 };

/**
 * A change that follows the pointer with no button held, begun by a key (G to grab, S to
 * size): a click keeps it, Escape drops it.
 */
export function follow(tool: "move" | "scale"): void {
  if (gesture || !picked().length || useStudio.getState().playing || is3D(useStudio.getState().components)) return;
  const m = measured();
  const pin = document.querySelector<HTMLElement>("[data-stage] [data-entity]")?.getBoundingClientRect();
  if (!m) return;
  const from = { ...pointer };
  // Frame units for each pixel of the screen, as the lens has the picture now.
  const scale = m.frameWidth / (m.fitted.width * useLens.getState().zoom);
  const centre = pin ? { x: pin.left + pin.width / 2, y: pin.top + pin.height / 2 } : from;
  const reach = Math.max(8, Math.hypot(from.x - centre.x, from.y - centre.y));
  beginChange(tool);
  useTool.setState({ following: tool });
  const move = (e: PointerEvent) => {
    if (tool === "move")
      changeTo({ kind: "move", dx: (e.clientX - from.x) * scale, dy: -(e.clientY - from.y) * scale });
    else {
      const f = Math.hypot(e.clientX - centre.x, e.clientY - centre.y) / reach;
      changeTo({ kind: "scale", fx: f, fy: f });
    }
  };
  const stop = () => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerdown", press, true);
    window.removeEventListener("keydown", key, true);
  };
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const press = (e: PointerEvent) => {
    swallow(e);
    stop();
    // The click that keeps the change is not a pick.
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true), 400);
    void endChange(e.button === 0);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape" && e.key !== "Enter") return;
    swallow(e);
    stop();
    void endChange(e.key === "Enter");
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("keydown", key, true);
}

/** Keeps track of the pointer, so that a change begun by a key starts where it is. */
export function installPointer(): () => void {
  const seen = (e: PointerEvent) => (pointer = { x: e.clientX, y: e.clientY });
  window.addEventListener("pointermove", seen, { capture: true, passive: true });
  return () => window.removeEventListener("pointermove", seen, true);
}

/** Test helper. */
export function resetHandles() {
  gesture = null;
  useTool.setState({ tool: "move", following: null, busy: false, ended: 0 });
}
