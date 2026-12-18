/**
 * An animation's clips as the project file writes them (`[clips]`, one clip a line): each
 * clip's picture, the cell its frames have, where its first frame starts, how many frames, how
 * fast, whether it loops, and the events its frames send; a line with one value of a clip
 * written over; and what a clip shows at a moment. Everything here is read from text and
 * worked on as text (text is truth): nothing here knows the page or the engine.
 */

/** What a frame of a clip sends as it comes up: `{ frame = 2, name = "footstep" }`, frames from 0. */
export interface ClipEvent {
  frame: number;
  name: string;
}

/** A clip of `[clips]`; what its line leaves out is null, and the engine's own value holds. */
export interface SheetClip {
  name: string;
  /** From 1. */
  line: number;
  /** The picture its frames are on; null: the sprite's own picture. */
  image: string | null;
  /** A frame's size in the picture's pixels. */
  frame: [w: number, h: number] | null;
  /** Where the first frame starts; null: the picture's corner, 0, 0. */
  at: [x: number, y: number] | null;
  count: number | null;
  /** Frames a second; null: the engine's 10. */
  fps: number | null;
  /** False only where the line says `loop = false`: it plays once and stays on its last frame. */
  loop: boolean;
  /** The event sent when a clip that does not loop is over. */
  end: string | null;
  events: ClipEvent[];
  /** The clip's value as written: the table on its line, without a comment after it. */
  text: string;
}

/** What the engine plays a clip at when its line names no speed. */
export const ENGINE_FPS = 10;
/** The most frames a second the engine takes (E0408 over it). */
export const MOST_FPS = 240;
/** The most frames the engine takes in a clip. */
export const MOST_FRAMES = 4096;

/** The entries of a table written on one line, `{ a = 1, b = [2, 3] }`, in the order written; null: not such a table. */
export function entriesOf(table: string): [key: string, value: string][] | null {
  const text = table.trim();
  if (!text.startsWith("{") || !text.endsWith("}")) return null;
  const inner = text.slice(1, -1);
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (c === '"' && inner[i - 1] !== "\\") quoted = !quoted;
    if (quoted) continue;
    if (c === "[" || c === "{") depth++;
    if (c === "]" || c === "}") depth--;
    if (c === "," && depth === 0) {
      parts.push(inner.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(inner.slice(from));
  const entries: [string, string][] = [];
  for (const part of parts) {
    if (!part.trim()) continue;
    const eq = part.indexOf("=");
    if (eq < 0) return null;
    entries.push([part.slice(0, eq).trim(), part.slice(eq + 1).trim()]);
  }
  return entries;
}

/** A table on one line from its entries. */
const tableOf = (entries: readonly (readonly [string, string])[]) =>
  entries.length ? `{ ${entries.map(([key, value]) => `${key} = ${value}`).join(", ")} }` : "{}";

const text = (written: string | undefined): string | null => {
  const found = written === undefined ? null : /^"((?:[^"\\]|\\.)*)"$/.exec(written);
  return found ? found[1]!.replace(/\\(["\\])/g, "$1") : null;
};
const number = (written: string | undefined): number | null => {
  if (written === undefined || !/^[+-]?\d[\d_]*(\.\d+)?$/.test(written)) return null;
  return Number(written.replace(/_/g, ""));
};
const pair = (written: string | undefined): [number, number] | null => {
  const found = written === undefined ? null : /^\[\s*([^,\]]+?)\s*,\s*([^,\]]+?)\s*\]$/.exec(written);
  const [a, b] = [number(found?.[1]), number(found?.[2])];
  return a === null || b === null ? null : [a, b];
};
/** Text as TOML writes it between quotes. */
export const quoted = (value: string) => `"${value.replace(/(["\\])/g, "\\$1")}"`;

function eventsOf(written: string | undefined): ClipEvent[] {
  if (written === undefined || !written.startsWith("[") || !written.endsWith("]")) return [];
  const events: ClipEvent[] = [];
  for (const one of written.matchAll(/\{[^{}]*\}/g)) {
    const entries = new Map(entriesOf(one[0]) ?? []);
    const frame = number(entries.get("frame"));
    const name = text(entries.get("name"));
    if (frame !== null && name !== null) events.push({ frame, name });
  }
  return events;
}

/** A clip from its name, its line and the table its line writes; null when that is no table on one line. */
export function clipOf(name: string, line: number, written: string): SheetClip | null {
  const entries = entriesOf(written);
  if (!entries) return null;
  const said = new Map(entries);
  return {
    name,
    line,
    image: text(said.get("image")),
    frame: pair(said.get("frame")),
    at: pair(said.get("at")),
    count: number(said.get("count")),
    fps: number(said.get("fps")),
    loop: said.get("loop") !== "false",
    end: text(said.get("end")),
    events: eventsOf(said.get("events")),
    text: written.trim(),
  };
}

/** A line's value, without the comment after it. */
function valueOf(line: string): string {
  const eq = line.indexOf("=");
  let quoted = false;
  let end = line.length;
  for (let i = eq + 1; i < line.length; i++) {
    if (line[i] === '"' && line[i - 1] !== "\\") quoted = !quoted;
    if (line[i] === "#" && !quoted) {
      end = i;
      break;
    }
  }
  return line.slice(eq + 1, end).trim();
}

/** What the project file writes of its clips; `clips` is null for a file with no `[clips]` table. */
export interface ClipsWritten {
  /** The line `[clips]` is on, from 1. */
  line: number | null;
  clips: SheetClip[] | null;
  /** Clips the table writes in a way this does not read (a value over several lines): their names. */
  unread: string[];
}

/** Reads the clips of a project file's text, line by line: a comment is none of it. */
export function clipsOf(project: string): ClipsWritten {
  const out: ClipsWritten = { line: null, clips: null, unread: [] };
  let inside = false;
  project.split("\n").forEach((raw, at) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    if (line.startsWith("[")) {
      inside = /^\[clips\]\s*(#.*)?$/.test(line);
      if (inside && out.clips === null) {
        out.clips = [];
        out.line = at + 1;
      }
      return;
    }
    if (!inside || !out.clips) return;
    const key = /^([\w-]+)\s*=/.exec(line)?.[1];
    if (!key) return;
    const clip = clipOf(key, at + 1, valueOf(line));
    if (clip) out.clips.push(clip);
    else out.unread.push(key);
  });
  return out;
}

/** The pictures the clips are on, in the order first named; a clip that names none is the sprite's own (null). */
export function sheetsOf(clips: readonly SheetClip[]): (string | null)[] {
  return [...new Set(clips.map((c) => c.image))];
}

/** What a row of the clip's inspector sets. */
export type ClipChange =
  | { set: "frame"; value: [number, number] }
  | { set: "at"; value: [number, number] }
  | { set: "count"; value: number }
  | { set: "fps"; value: number }
  | { set: "loop"; value: boolean }
  /** Empty: no event is sent at the end. */
  | { set: "end"; value: string }
  /** The event the frame `frame` sends, from 0; an empty name takes it away. */
  | { set: "event"; frame: number; value: string };

const plain = (value: number) => String(Number(value.toFixed(4)));

/**
 * The clip's table with one value written over, every other entry as it was written and in
 * its place; a value the line did not write goes at its end. `loop` is written only as
 * `loop = false` (a clip loops unless it says so), and a clip set to loop lets go of its
 * `end`, which the engine refuses on a clip that loops (E0408).
 */
export function changed(clip: SheetClip, change: ClipChange): string {
  const entries = (entriesOf(clip.text) ?? []).map(([key, value]) => [key, value] as [string, string]);
  const put = (key: string, value: string | null) => {
    const at = entries.findIndex(([k]) => k === key);
    if (value === null) {
      if (at >= 0) entries.splice(at, 1);
    } else if (at >= 0) entries[at] = [key, value];
    else entries.push([key, value]);
  };
  switch (change.set) {
    case "frame":
    case "at":
      put(change.set, `[${plain(change.value[0])}, ${plain(change.value[1])}]`);
      break;
    case "count": {
      put("count", plain(change.value));
      // An event of a frame the clip no longer has would be refused: it goes with the frame.
      const kept = clip.events.filter((e) => e.frame < change.value);
      if (kept.length !== clip.events.length) put("events", eventsText(kept));
      break;
    }
    case "fps":
      put("fps", plain(change.value));
      break;
    case "loop":
      put("loop", change.value ? null : "false");
      if (change.value) put("end", null);
      break;
    case "end":
      put("end", change.value ? quoted(change.value) : null);
      break;
    case "event": {
      const others = clip.events.filter((e) => e.frame !== change.frame);
      const events = change.value ? [...others, { frame: change.frame, name: change.value }] : others;
      put("events", eventsText(events.sort((a, b) => a.frame - b.frame)));
      break;
    }
  }
  return tableOf(entries);
}

function eventsText(events: readonly ClipEvent[]): string | null {
  if (!events.length) return null;
  return `[${events.map((e) => `{ frame = ${e.frame}, name = ${quoted(e.name)} }`).join(", ")}]`;
}

/**
 * Why a change cannot be written, by what the engine holds a clip to (E0408): null when it
 * can. The words are the caller's to say; this names which rule.
 */
export function refusedBy(clip: SheetClip, change: ClipChange): "whole" | "frames" | "fps" | "size" | "at" | null {
  const whole = (n: number) => Number.isInteger(n);
  switch (change.set) {
    case "frame":
      return change.value.every((n) => whole(n) && n >= 1 && n <= 16384) ? null : "size";
    case "at":
      return change.value.every((n) => whole(n) && n >= 0) ? null : "at";
    case "count":
      return whole(change.value) && change.value >= 1 && change.value <= MOST_FRAMES ? null : "frames";
    case "fps":
      return change.value > 0 && change.value <= MOST_FPS ? null : "fps";
    case "event":
      return whole(change.frame) && change.frame >= 0 && change.frame < (clip.count ?? 1) ? null : "whole";
    default:
      return null;
  }
}

/** A clip's frames as boxes on its picture, left to right from where it starts; none when the line gives no size. */
export function cellsOf(clip: SheetClip): { x: number; y: number; w: number; h: number }[] {
  if (!clip.frame) return [];
  const [w, h] = clip.frame;
  const [x, y] = clip.at ?? [0, 0];
  return Array.from({ length: clip.count ?? 1 }, (_, i) => ({ x: x + i * w, y, w, h }));
}

/** The frame a clip shows `seconds` into it, from 0: round and round, or held on its last when it plays once. */
export function frameAt(clip: Pick<SheetClip, "count" | "fps" | "loop">, seconds: number): number {
  const count = Math.max(1, clip.count ?? 1);
  const frame = Math.floor(Math.max(0, seconds) * (clip.fps ?? ENGINE_FPS));
  return clip.loop ? frame % count : Math.min(frame, count - 1);
}

/** A clip in brief, as the list of clips says one: "6 frames · 10/s", "3 frames · 12/s · once". */
export function clipBrief(clip: SheetClip): { frames: number | null; fps: number; once: boolean } {
  return { frames: clip.count, fps: clip.fps ?? ENGINE_FPS, once: !clip.loop };
}

/** One stretch of a run in which a thing played one clip: steps `from` to `to`, both in it. */
export interface Stretch {
  from: number;
  to: number;
  /** Null: the thing was not there, or played nothing. */
  clip: string | null;
}

/** A field's value step by step (`world.series`) as stretches of one value each. */
export function stretchesOf(values: readonly { step: number; value: unknown }[]): Stretch[] {
  const out: Stretch[] = [];
  for (const { step, value } of values) {
    const clip = typeof value === "string" && value ? value : null;
    const last = out.at(-1);
    if (last && last.clip === clip && last.to === step - 1) last.to = step;
    else out.push({ from: step, to: step, clip });
  }
  return out;
}

/** A place a clip is played from: a thing a scene declares with it, or a line of a script that sets it. */
export interface Play {
  file: string;
  /** From 1. */
  line: number;
  /** A scene's thing, by name; null for a script's line. */
  thing: string | null;
}

/** The table a line of a scene is under: the thing it writes. */
function thingAt(lines: readonly string[], line: number): string | null {
  for (let i = line - 1; i >= 0; i--) {
    const thing = /^\s*\[([^\].]+)[^\]]*\]/.exec(lines[i] ?? "")?.[1]?.trim();
    if (thing) return thing;
  }
  return null;
}

/**
 * Who plays a clip, from the engine's own answer for it (`graph.uses {kind: "clip"}`, r188):
 * each scene thing whose `Clip` starts with it and each script line that sets or spawns it.
 * The line of the project file that declares the clip is not a play. A scene's thing is named
 * from the file's text, by the table the line is under; nothing else is read from the text.
 */
export function playsFrom(
  uses: readonly { file: string; line: number; how: string }[],
  texts: Readonly<Record<string, string>>,
): Play[] {
  const plays = uses
    .filter((use) => use.how !== "project")
    .map((use) => {
      const lines = use.how === "scene" ? texts[use.file]?.split("\n") : undefined;
      return { file: use.file, line: use.line, thing: lines ? thingAt(lines, use.line) : null };
    });
  return plays.filter((p, i) => plays.findIndex((q) => q.file === p.file && q.line === p.line) === i);
}

/**
 * Of the lines the engine found naming the `Clip` part (`graph.uses`), those that name this
 * clip between quotes: a scene's `Clip = { name = "run" }`, whose thing is the table the line
 * is under, and a script's `set(hero, "Clip", "name", "run")`. A script that names the clip
 * through a variable cannot be followed from its text, and is not listed.
 */
export function playsOf(
  clip: string,
  uses: readonly { file: string; line: number; how: string }[],
  texts: Readonly<Record<string, string>>,
): Play[] {
  const named = new RegExp(`"${clip.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`);
  const plays: Play[] = [];
  for (const use of uses) {
    const lines = texts[use.file]?.split("\n");
    const line = lines?.[use.line - 1];
    if (!lines || line === undefined || !named.test(line)) continue;
    if (use.how !== "scene") {
      plays.push({ file: use.file, line: use.line, thing: null });
      continue;
    }
    let thing: string | null = null;
    for (let i = use.line - 1; i >= 0 && thing === null; i--) {
      thing = /^\s*\[([^\].]+)[^\]]*\]/.exec(lines[i]!)?.[1]?.trim() ?? null;
    }
    plays.push({ file: use.file, line: use.line, thing });
  }
  return plays.filter((p, i) => plays.findIndex((q) => q.file === p.file && q.line === p.line) === i);
}
