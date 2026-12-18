/**
 * The Animation layout's state (rest frame 5): the clips the project file writes, the picture
 * and the clip picked, who plays the clip (the lines the engine finds naming the `Clip` part,
 * `graph.uses`, and the things playing it in the running game, `world.query`), which clip the
 * followed thing plays over the run (`world.series`) and where the clips' events were sent
 * (`events.since`). A row of the clip's inspector is written into the project file by the
 * host, as one step of the undo stack. Nothing is worked out that the file or the engine
 * does not say.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { refreshInfo } from "./adding";
import { setArrangement, useArrangement } from "./arrangement";
import {
  changed,
  clipsOf,
  playsFrom,
  playsOf,
  quoted,
  refusedBy,
  stretchesOf,
  MOST_FPS,
  MOST_FRAMES,
  type ClipChange,
  type ClipsWritten,
  type Play,
  type SheetClip,
  type Stretch,
} from "./clips";
import { errorText, projectFolder, relativeTo } from "./model";
import { resetGame, useStudio } from "./store";
import { onFilesStep, refreshSteps } from "./trial";

/** A thing that has a `Clip` part in the running game, as `world.query` answers it. */
export interface Player {
  id: string;
  name: string | null;
  /** The clip it plays now; "" plays nothing. */
  clip: string;
  /** The frame showing, from 0, as the engine wrote it. */
  frame: number;
}

/** An event a clip's frame sent, at its step. */
export interface Sent {
  step: number;
  name: string;
  entity: string | null;
}

interface ClipsState {
  /** The project the rest was read of. */
  of: string | null;
  /** The project file's name in the game's folder. */
  file: string;
  written: ClipsWritten | null;
  /** The picture shown, as the clips name it; null: the clips that name none. Undefined: not chosen yet. */
  sheet: string | null | undefined;
  /** The clip picked, by name. */
  picked: string | null;
  /** Where each clip is played from, by clip; null until the engine has answered. */
  plays: Record<string, Play[]> | null;
  /** The engine's refusal of that read, in its words. */
  playsProblem: string | null;
  /** The things with a `Clip` in the running game; null: not read, or the game is not running. */
  players: Player[] | null;
  /** The clip the followed thing played, stretch by stretch of the run; null until read. */
  stretches: Stretch[] | null;
  /** The thing those stretches are of, by id. */
  stretchesOf: string | null;
  seriesProblem: string | null;
  /** The events the clips declare, as they were sent in the run so far. */
  sent: Sent[];
  /** Why the last change was not written: the editor's rule, or the engine's refusal in its words. */
  problem: string | null;
  /** The sections of the clip's inspector that are open. */
  open: Record<string, boolean>;
}

const empty: ClipsState = {
  of: null,
  file: "game.toml",
  written: null,
  sheet: undefined,
  picked: null,
  plays: null,
  playsProblem: null,
  players: null,
  stretches: null,
  stretchesOf: null,
  seriesProblem: null,
  sent: [],
  problem: null,
  open: { clip: true, events: true, plays: false },
};

export const useClips = create<ClipsState>(() => empty);
const set = (patch: Partial<ClipsState>) => useClips.setState(patch);

/** The clips on the picture shown, in the order written. */
export function shownClips(s: Pick<ClipsState, "written" | "sheet">): SheetClip[] {
  return (s.written?.clips ?? []).filter((c) => c.image === (s.sheet ?? null));
}

/** The clip picked, as the file writes it now. */
export function pickedClip(s: Pick<ClipsState, "written" | "picked">): SheetClip | null {
  return s.written?.clips?.find((c) => c.name === s.picked) ?? null;
}

/**
 * The thing the preview and the lanes follow: the picked thing when it has a `Clip`, else the
 * first thing that plays the picked clip now, else the first that plays any clip of the picture.
 */
export function followed(
  players: readonly Player[] | null,
  selection: string | null,
  picked: string | null,
  shown: readonly SheetClip[],
): Player | null {
  if (!players?.length) return null;
  const names = new Set(shown.map((c) => c.name));
  return (
    players.find((p) => p.id === selection) ??
    players.find((p) => p.clip === picked) ??
    players.find((p) => names.has(p.clip)) ??
    null
  );
}

let asked = 0;

/** Reads the project file's clips as they are on disk; the picked clip stays picked while the file still writes it. */
export async function readClips(): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return set({ ...empty });
  const mine = ++asked;
  const text = await call(commands.fsReadText(project)).catch(() => null);
  if (mine !== asked || useStudio.getState().project !== project) return;
  const written = text === null ? null : clipsOf(text);
  const was = useClips.getState();
  const fresh = was.of !== project;
  const clips = written?.clips ?? [];
  const kept = !fresh && clips.find((c) => c.name === was.picked);
  // The picture stays while a clip is still on it; else the first clip's.
  const sheet = kept
    ? kept.image
    : !fresh && was.sheet !== undefined && clips.some((c) => c.image === was.sheet)
      ? was.sheet
      : (clips[0]?.image ?? undefined);
  const picked = kept ? kept.name : (clips.find((c) => c.image === (sheet ?? null))?.name ?? null);
  set({
    ...(fresh ? empty : null),
    of: project,
    file: relativeTo(projectFolder(project), project) ?? "game.toml",
    written,
    sheet,
    picked,
  });
}

/** Picks a clip, and shows the picture it is on. */
export function pickClip(name: string): void {
  const clip = useClips.getState().written?.clips?.find((c) => c.name === name);
  if (!clip) return;
  set({ picked: name, sheet: clip.image, problem: null });
}

/** Shows the clips of a picture, by its path as the clips name it; the first of them is picked. */
export function showSheet(image: string | null): void {
  const first = useClips.getState().written?.clips?.find((c) => c.image === image);
  if (first) set({ sheet: image, picked: first.name, problem: null });
}

/** Opens a section of the clip's inspector, or folds it. */
export function showClipSection(name: string, open: boolean): void {
  useClips.setState((s) => ({ open: { ...s.open, [name]: open } }));
}

type Uses = { uses?: { file: string; line: number; how: string }[] };

/** The engine's refusal of a kind of `graph.uses` it does not find yet (E0413 names the kinds it has). */
const lacksKind = (refusal: unknown) => /^E041[23]\b/.test(errorText(refusal));

/** Whether the engine in use finds a clip's uses itself (r188); null until it has been asked. */
let findsClips: { of: string; finds: boolean } | null = null;

/**
 * Who plays each clip. An engine that finds a clip's uses is asked clip by clip, and its
 * answer is the list. One from before refuses the kind: it is asked for every line that
 * names the `Clip` part or its `name` field instead, and those lines' text says which clip.
 */
export async function readPlays(): Promise<void> {
  const project = useStudio.getState().project;
  const clips = useClips.getState().written?.clips;
  if (!project || !clips) return;
  const read = async (params: Record<string, string>) =>
    (JSON.parse(await call(commands.engineRead("graph.uses", JSON.stringify(params)))) as Uses).uses ?? [];
  const folder = projectFolder(project);
  const textsOf = async (uses: readonly { file: string; how: string }[], all: boolean) => {
    const texts: Record<string, string> = {};
    for (const file of new Set(uses.filter((u) => all || u.how === "scene").map((u) => u.file))) {
      // oxlint-disable-next-line no-await-in-loop -- one file read at a time, in order; the loop stops or skips by what each read finds
      const text = await call(commands.fsReadText(`${folder}/${file}`)).catch(() => null);
      if (text !== null) texts[file] = text;
    }
    return texts;
  };
  try {
    let plays: Record<string, Play[]> | null = null;
    if (clips.length > 0 && (findsClips?.of !== project || findsClips.finds)) {
      try {
        const said: Record<string, Awaited<ReturnType<typeof read>>> = {};
        // oxlint-disable-next-line no-await-in-loop -- one engine request at a time, in order, on the game's one session
        for (const clip of clips) said[clip.name] = await read({ kind: "clip", name: clip.name });
        const texts = await textsOf(Object.values(said).flat(), false);
        plays = Object.fromEntries(clips.map((c) => [c.name, playsFrom(said[c.name]!, texts)]));
        findsClips = { of: project, finds: true };
      } catch (e) {
        if (!lacksKind(e)) throw e;
        findsClips = { of: project, finds: false };
      }
    }
    if (!plays) {
      const uses = [
        ...(await read({ kind: "part", name: "Clip" })),
        ...(await read({ kind: "field", name: "name", part: "Clip" })),
      ];
      const texts = await textsOf(uses, true);
      plays = Object.fromEntries(clips.map((c) => [c.name, playsOf(c.name, uses, texts)]));
    }
    if (useStudio.getState().project !== project) return;
    set({ plays, playsProblem: null });
  } catch (e) {
    if (useStudio.getState().project === project) set({ plays: null, playsProblem: errorText(e) });
  }
}

type Queried = {
  entities?: { id: string; name: string | null; components?: { Clip?: { name?: unknown; frame?: unknown } } }[];
};

/** The things' clips are read at most this often while the game plays. */
const PLAYERS_MS = 50;

let playersAsked = 0;

/** Reads the things with a `Clip` as the game stands: which clip each plays, and the frame showing. */
export async function readPlayers(): Promise<void> {
  const mine = ++playersAsked;
  if (useStudio.getState().phase !== "ready") return set({ players: null });
  try {
    const params = JSON.stringify({ with: ["Clip"], fields: ["Clip.name", "Clip.frame"] });
    const said = JSON.parse(await call(commands.engineRead("world.query", params))) as Queried;
    if (mine !== playersAsked) return;
    set({
      players: (said.entities ?? []).map((e) => ({
        id: e.id,
        name: e.name ?? null,
        clip: typeof e.components?.Clip?.name === "string" ? e.components.Clip.name : "",
        frame: typeof e.components?.Clip?.frame === "number" ? e.components.Clip.frame : 0,
      })),
    });
  } catch {
    if (mine === playersAsked) set({ players: null });
  }
}

let seriesAsked = 0;

/**
 * Reads which clip a thing played at every step of a stretch of the run, and the events the
 * clips declare as they were sent. `to` is where the game has come to: the engine plays that
 * far again aside.
 */
export async function readRun(entity: string, from: number, to: number, events: readonly string[]): Promise<void> {
  const mine = ++seriesAsked;
  if (useStudio.getState().phase !== "ready" || to < from) return;
  try {
    const params = JSON.stringify({ entity, component: "Clip", field: "name", from, to });
    const said = JSON.parse(await call(commands.engineRead("world.series", params))) as {
      values?: { step: number; value: unknown }[] | null;
    };
    const sent: Sent[] = [];
    if (events.length) {
      const all = JSON.parse(await call(commands.engineRead("events.since", "{}"))) as {
        events?: { step: number; name: string; entity?: string | null }[];
      };
      for (const e of all.events ?? [])
        if (events.includes(e.name)) sent.push({ step: e.step, name: e.name, entity: e.entity ?? null });
    }
    if (mine !== seriesAsked) return;
    set({ stretches: stretchesOf(said.values ?? []), stretchesOf: entity, sent, seriesProblem: null });
  } catch (e) {
    if (mine === seriesAsked) set({ stretches: null, stretchesOf: entity, seriesProblem: errorText(e) });
  }
}

/** Why the editor does not send a change to be written, in words. */
function refusal(rule: NonNullable<ReturnType<typeof refusedBy>>): string {
  switch (rule) {
    case "frames":
      return tx`A clip has a whole number of frames, from 1 to ${MOST_FRAMES}.`;
    case "fps":
      return tx`A clip shows more than 0 frames a second, and ${MOST_FPS} at most.`;
    case "size":
      return tx("A frame is a whole number of the picture's pixels each way, 1 at least.");
    case "at":
      return tx("A clip starts at a whole pixel of the picture, 0 or more each way.");
    default:
      return tx("That frame is not one of this clip's.");
  }
}

/**
 * Writes one value of a clip into the project file: its line's own value changes and nothing
 * else, as one step that Undo takes back. The game then loads its files again. What the
 * engine refuses of the clip is said in its words, with nothing written. True when written.
 */
export async function writeClip(name: string, change: ClipChange): Promise<boolean> {
  const clip = useClips.getState().written?.clips?.find((c) => c.name === name);
  if (!clip) return false;
  const rule = refusedBy(clip, change);
  if (rule) {
    set({ problem: refusal(rule) });
    return false;
  }
  const value = changed(clip, change);
  if (value === clip.text) {
    set({ problem: null });
    return false;
  }
  try {
    const done = await call(commands.engineClipWrite(name, value));
    set({ problem: null });
    if (done.step === 0) return false;
    await refreshSteps();
    await readClips();
    // The game takes its project file when it is loaded again.
    await resetGame();
    await refreshInfo();
    void readPlays();
    return true;
  } catch (e) {
    set({ problem: errorText(e) });
    await readClips();
    return false;
  }
}

/**
 * Adds a clip on the picture shown, as a line after the table's last: one frame of the picked
 * clip's size at the picture's corner, under the first name of `clip`, `clip_2`… the file
 * does not write. One step that Undo takes back; it is then the clip picked.
 */
export async function addClip(): Promise<boolean> {
  const s = useClips.getState();
  if (!s.written) return false;
  const taken = new Set([...(s.written.clips ?? []).map((c) => c.name), ...s.written.unread]);
  let name = "clip";
  for (let n = 2; taken.has(name); n++) name = `clip_${n}`;
  const like = pickedClip(s) ?? shownClips(s)[0] ?? null;
  const [w, h] = like?.frame ?? [16, 16];
  const image = s.sheet ? `image = ${quoted(s.sheet)}, ` : "";
  try {
    const done = await call(commands.engineClipWrite(name, `{ ${image}frame = [${w}, ${h}], at = [0, 0], count = 1 }`));
    set({ problem: null });
    if (done.step === 0) return false;
    await refreshSteps();
    await readClips();
    pickClip(name);
    await resetGame();
    await refreshInfo();
    void readPlays();
    return true;
  } catch (e) {
    set({ problem: errorText(e) });
    return false;
  }
}

/** Arranges the window for an animation's clips, with `clip` picked when the file writes it. */
export async function openClips(clip?: string): Promise<void> {
  setArrangement("animation");
  await readClips();
  if (clip) pickClip(clip);
  void readPlays();
  void readPlayers();
}

/** The clips are read again when the game is loaded again and when a step of files is undone or redone. */
export function installClips(): () => void {
  const shown = () => useArrangement.getState().arrangement === "animation";
  // The things' clips are read as the game steps: at once when a read is due, else a moment later.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const soon = () => {
    if (timer) return;
    timer = setTimeout(
      () => {
        timer = null;
        last = Date.now();
        void readPlayers();
      },
      Math.max(0, last + PLAYERS_MS - Date.now()),
    );
  };
  const offGame = useStudio.subscribe((s, was) => {
    if (s.project !== was.project) set({ ...empty });
    if (!shown()) return;
    if (s.info !== was.info || s.project !== was.project) void readClips().then(readPlays);
    if (s.step !== was.step || s.phase !== was.phase || s.info !== was.info) soon();
  });
  const offFiles = onFilesStep(() => {
    if (shown()) void readClips().then(readPlays);
  });
  return () => {
    offGame();
    offFiles();
    if (timer) clearTimeout(timer);
  };
}
