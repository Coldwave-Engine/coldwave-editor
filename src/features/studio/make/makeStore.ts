/**
 * Make, with the editor's own stub: which kind of file is asked for, in what words, like which of
 * the game's pictures, in what cell, with which frames and the game's own colours, from which
 * connection and how many tries; the tries the stub answered (its files, by seed), and the one
 * kept: copied into the game with its source note, on trial, one step Undo takes away (with the
 * note). Nothing reaches a service: the stub reads its own files.
 */
import { create } from "zustand";
import type { Connection, StubAnswer } from "@/bindings";
import { currentEngineSettings } from "@/platform/engineSettings";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { asMakeKind, kindRow, MAKE_KIND_ROWS, type MakeKind } from "./makeKinds";
import { loadLibrary, pickFile, useLibrary } from "../library";
import { errorText } from "../model";
import { readFrom, readSources, useSources } from "../notes";
import { useStudio } from "../store";
import { replayPlan, type ReplayRun, type ReplayScope } from "./replay";
import { beforeWriting } from "../trial";

/** The kinds Make asks for (makeKinds.ts), with the word a connection makes them by. */
export const MAKE_KINDS: readonly [kind: MakeKind, plural: string, makes: string][] = MAKE_KIND_ROWS.map((r) => [
  r.kind,
  r.plural,
  r.makes,
]);

/** A try the stub answered, with its letter. */
export interface Try extends StubAnswer {
  letter: string;
  n: number;
}

export const useMake = create<{
  kind: MakeKind;
  words: string;
  tries: number;
  /** The connection chosen, by id. */
  by: string | null;
  connections: Connection[] | null;
  problem: string | null;
  /** A picture of the game's own the person shows with the ask, from the game's folder. */
  like: string | null;
  cell: [number, number];
  frames: string;
  /** The game's own colours, read from its pictures; null while they are read. */
  palette: string[] | null;
  /** The tries the stub answered for the last ask, and which is picked. */
  made: Try[] | null;
  picked: number | null;
  asking: boolean;
  keeping: boolean;
  replay: ReplayRun | null;
  /** Seeds given so far: the next ask goes on from here, so each ask has tries of its own. */
  seeds: number;
  /** What was kept last: its path in the game, and the step Undo takes it out by. */
  kept: { path: string; letter: string } | null;
  /** Whether this build has the editor's own stub with its files (a debug build). */
  stub: boolean;
  /**
   * The tries seen in the game: a picture a try, drawn by its own copy of the game with the try
   * in place at `at`, at the running game's step; null when not seen (no game running, or no
   * place the game names). `seeing` while the copies draw.
   */
  seen: { at: string; tries: { pictures: string[]; every: number }[] } | null;
  seeing: boolean;
  /** The picked try, live: served from its own copy, following the game; its latest picture. */
  live: { n: number; picture: string } | null;
}>(() => ({
  kind: "sheet",
  words: "",
  tries: 3,
  by: null,
  connections: null,
  problem: null,
  like: null,
  cell: [16, 16],
  frames: "",
  palette: null,
  made: null,
  picked: null,
  asking: false,
  keeping: false,
  replay: null,
  seeds: 0,
  kept: null,
  stub: false,
  seen: null,
  seeing: false,
  live: null,
}));

/** Asks which connections there are. */
export async function readConnections(): Promise<void> {
  try {
    const said = await call(commands.connectionsList());
    useMake.setState({ connections: said.connections, stub: said.stub, problem: null });
  } catch {
    // No saved words for an unread connection list: leave the line out, including transport details.
    // Unread is not an empty list of configured connections.
    useMake.setState({ connections: null, stub: false, problem: null });
  }
}

/** The connections that make `kind` and can be asked now (a real service is off, so is Blender). */
export function makersOf(connections: readonly Connection[], kind: MakeKind): Connection[] {
  const word = MAKE_KINDS.find(([k]) => k === kind)?.[2];
  return word ? connections.filter((c) => c.on && c.makes.includes(word)) : [];
}

/** The picture the picked thing names (its Sprite's image), where a try of a picture goes. */
export function namedPicture(): string | null {
  const values = useStudio.getState().values;
  const image = values.find((c) => c.component === "Sprite")?.fields.find((f) => f.name === "image")?.value;
  return image?.kind === "text" && image.value ? image.value : null;
}

/** The frames said ("walk 4, spit 2"), a name a group. */
export function framesOf(said: string): string[] {
  return said
    .split(/[,·]/)
    .map((one) => one.trim())
    .filter(Boolean);
}

let request = 0;

/** Asks the stub for the tries: one a seed, going on from the seeds given before. */
export async function askTries(): Promise<void> {
  const { kind, tries, seeds, asking, keeping, replay } = useMake.getState();
  // Reusing a recorded seed does not rewind the ordinary ask's sequence.
  const savedSeed = replay?.steps[0]?.note.seed;
  if (asking || keeping) return;
  const ticket = ++request;
  const word = MAKE_KINDS.find(([k]) => k === kind)?.[2] ?? "";
  const asked = Array.from({ length: tries }, (_, i) => (savedSeed ?? seeds) + i);
  await stopLive();
  if (ticket !== request) return;
  useMake.setState({ asking: true, problem: null, made: null, picked: null, kept: null, seen: null });
  try {
    const answers = await call(commands.makeTries(word, asked));
    if (ticket !== request) return;
    const made = answers.map((answer, i) => ({ ...answer, letter: String.fromCharCode(65 + i), n: i + 1 }));
    useMake.setState({
      made,
      seeds: savedSeed === undefined ? seeds + tries : seeds,
      asking: false,
      picked: null,
      seen: null,
    });
  } catch (e) {
    if (ticket !== request) return;
    useMake.setState({ asking: false, problem: errorText(e) });
    return;
  }
  await seeTries();
}

/**
 * The tries seen in the game: each drawn by its own copy of the running game with the try put
 * where the picked thing names its picture, at the step the game stands at. Nothing when no game
 * runs or the picked thing names no picture; the cards still show each try.
 */
export async function seeTries(): Promise<void> {
  const { made, kind } = useMake.getState();
  const at = namedPicture();
  if (!made || !at || kindRow(kind).file === "sound" || useStudio.getState().phase !== "ready") return;
  useMake.setState({ seeing: true });
  try {
    const tries = await call(
      commands.makeTriesSeen(
        currentEngineSettings().frostPath || null,
        at,
        made.map((t) => t.file),
      ),
    );
    if (useMake.getState().made !== made) return;
    useMake.setState({
      seen: { at, tries: tries.map((t) => ({ pictures: t.frames.map((f) => f.png), every: t.every })) },
      seeing: false,
    });
  } catch (e) {
    if (useMake.getState().made === made) useMake.setState({ seeing: false, problem: errorText(e) });
  }
}

/** Live copies being started: one may be served before the window knows it. */
let starting = 0;

/**
 * Picks the try `n` (from 1): its card and its picture in the game are marked. Seen in the game,
 * it goes live there: its own copy of the game follows the game as it plays.
 */
export async function pickTry(n: number): Promise<void> {
  const { made, seen, live } = useMake.getState();
  const one = made?.find((t) => t.n === n);
  if (!one) return;
  useMake.setState({ picked: n });
  if (!seen || live?.n === n) return;
  starting++;
  try {
    const frame = await call(commands.makeSeenLive(currentEngineSettings().frostPath || null, seen.at, one.file));
    if (useMake.getState().picked === n && useMake.getState().seen)
      useMake.setState({ live: { n, picture: frame.png } });
    // Let go while it started: it ends now.
    else await call(commands.makeSeenStop()).catch(() => false);
  } catch {
    // Not live: the column cycles its pictures as before.
  } finally {
    starting--;
  }
}

let following = false;
let behind = false;

/** The live try goes where the game went; one request at a time, the newest last. */
export async function followLive(): Promise<void> {
  if (!useMake.getState().live) return;
  if (following) {
    behind = true;
    return;
  }
  following = true;
  do {
    behind = false;
    try {
      // oxlint-disable-next-line no-await-in-loop -- follows the engine's frames one after another, each asked after the last arrived
      const frame = await call(commands.makeSeenFollow());
      const live = useMake.getState().live;
      if (live) useMake.setState({ live: { ...live, picture: frame.png } });
    } catch {
      break;
    }
  } while (behind && useMake.getState().live);
  following = false;
}

/** The live try stops: Not these, leaving Make. Its engine ends. */
export async function stopLive(): Promise<void> {
  if (!useMake.getState().live && starting === 0) return;
  useMake.setState({ live: null });
  await call(commands.makeSeenStop()).catch(() => false);
}

/** Not these: the tries go, nothing was written. */
export function dropTries(): void {
  if (useMake.getState().keeping) return;
  request++;
  useMake.setState({ made: null, picked: null, seen: null, replay: null, asking: false, seeing: false });
  void stopLive();
}

/** Where a kept try goes in the game: art/ or sounds/, named for what it is for, a free name. */
export function placeFor(
  name: string,
  kind: MakeKind,
  forWhat: string | null,
  words: string,
  taken: ReadonlySet<string>,
) {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
  const folder = kindRow(kind).folder;
  const stem =
    (forWhat ?? words)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .slice(0, 3)
      .join("_") || "made";
  let path = `${folder}/${stem}${ext}`;
  for (let n = 2; taken.has(path) || taken.has(`${path}.from.toml`); n++) path = `${folder}/${stem}_${n}${ext}`;
  return path;
}

/**
 * The chain a try kept now is a step of: made like a kept step of a chain, that chain's next
 * step, made from it; else the start of a chain of its own, named for what it is for. No earlier
 * note is written again: how many steps there are is counted where the chain is read.
 */
export async function chainFor(
  like: string | null,
  name: string,
): Promise<{ chain: string; step: number; in: string[] }> {
  const said = like ? (await readFrom(like))?.note : null;
  if (said?.chain && typeof said.step === "number") return { chain: said.chain, step: said.step + 1, in: [like!] };
  return { chain: name, step: 1, in: [] };
}

/** Keeps the picked try in the game, on trial: one step Undo takes away with its note. */
export async function keepTry(forWhat: string | null): Promise<void> {
  const {
    made,
    picked,
    kind,
    words,
    like,
    cell,
    frames,
    palette,
    replay,
    keeping,
    kept: alreadyKept,
  } = useMake.getState();
  const one = made?.find((t) => t.n === picked);
  const project = useStudio.getState().project;
  if (!one || !project || keeping || alreadyKept) return;
  useMake.setState({ keeping: true });
  const ticket = request;
  const taken = new Set([
    ...(useLibrary.getState().files ?? []).map((f) => f.path),
    ...Object.keys(useSources.getState().notes),
  ]);
  // Seen in the game, the try goes where the picked thing names its picture, in place of it.
  const seenAt = replay ? undefined : useMake.getState().seen?.at;
  const source = replay?.steps[0];
  const path =
    seenAt ??
    placeFor(
      one.name,
      kind,
      source
        ? source.path
            .split("/")
            .pop()!
            .replace(/\.[^.]*$/, "")
        : forWhat,
      words,
      taken,
    );
  const replace = !!seenAt && taken.has(seenAt);
  const kept = new Date().toISOString();
  // A new chain is named as the file is: its stem.
  const stem = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
  try {
    const chained = source
      ? { chain: source.note.chain!, step: source.step, in: (source.note.in ?? []).map((p) => replay!.outputs[p] ?? p) }
      : await chainFor(like, stem);
    if (ticket !== request) return;
    await beforeWriting([path, `${path}.from.toml`], "made");
    if (ticket !== request) return;
    await call(
      commands.makeKeep(
        one.file,
        path,
        {
          service: "stub",
          asked: source?.note.asked ?? words.trim(),
          seed: one.seed,
          try: one.n,
          cost: one.cost,
          like: source ? (source.note.like ?? []).map((p) => replay!.outputs[p] ?? p) : like ? [like] : [],
          cell: kind === "sheet" || kind === "tileset" ? (source?.note.cell ?? cell) : null,
          frames: kind === "sheet" ? (source?.note.frames ?? framesOf(frames)) : [],
          colours: source ? (source.note.colours ?? []) : (palette ?? []),
          kept,
          chain: chained.chain,
          step: chained.step,
          in: chained.in,
        },
        replace,
      ),
    );
    if (ticket !== request) return;
    // Kept, the live copy has ended with it (the host stops it on Keep).
    useMake.setState({ kept: { path, letter: one.letter }, problem: null, seen: null, live: null });
    await loadLibrary();
    if (ticket !== request) return;
    pickFile(path);
    await readSources();
    if (ticket !== request) return;
    if (replay && source) {
      // Later saved steps can name any earlier keep of this step. They now use its new output.
      const outputs = { ...replay.outputs };
      for (const file of [source, ...source.earlier]) outputs[file.path] = path;
      const next = { ...replay, steps: replay.steps.slice(1), outputs };
      useMake.setState({ replay: next.steps.length ? next : null, keeping: false });
      if (next.steps.length) await askReplayStep();
    }
  } catch (e) {
    if (ticket !== request) return;
    const letter = one.letter;
    const why = errorText(e);
    useMake.setState({ problem: tx`${letter} was not kept: ${why}` });
  } finally {
    if (ticket === request) useMake.setState({ keeping: false });
  }
}

/** Replays saved steps with the editor's stub, stopping at every set of tries for a keep. */
export async function startReplay(scope: ReplayScope): Promise<void> {
  const { asking, keeping, made, kept } = useMake.getState();
  const path = useLibrary.getState().picked;
  if (!path || asking || keeping || (made && !kept)) return;
  const ticket = ++request;
  useMake.setState({ asking: true, problem: null });
  await readConnections();
  if (ticket !== request) return;
  await readSources();
  if (ticket !== request) return;
  const steps = replayPlan(useSources.getState().notes, path, scope);
  const kinds = { ...useLibrary.getState().kinds };
  const { stub, connections } = useMake.getState();
  const supported =
    steps.length > 0 &&
    stub &&
    steps.every((step) => {
      const kind = asMakeKind(kinds[step.path]);
      return step.note.asked?.trim() && kind && makersOf(connections ?? [], kind).some((c) => c.id === "stub");
    });
  if (!supported) {
    useMake.setState({
      asking: false,
      problem: tx("Replay needs a saved ask and a kind the stub makes for every step."),
    });
    return;
  }
  useMake.setState({ asking: false, replay: { steps, kinds, outputs: {} } });
  await askReplayStep();
}

async function askReplayStep(): Promise<void> {
  const replay = useMake.getState().replay;
  const step = replay?.steps[0];
  if (!step || !replay) return;
  const note = step.note;
  const like = note.like?.[0];
  useMake.setState({
    kind: asMakeKind(replay.kinds[step.path]) ?? "picture",
    words: note.asked!,
    by: "stub",
    like: like ? (replay.outputs[like] ?? like) : null,
    cell: note.cell ?? [16, 16],
    frames: (note.frames ?? []).join(", "),
  });
  await askTries();
}

// A late answer from the previous game cannot start a replay in the next one.
useStudio.subscribe((now, was) => {
  if (now.project === was.project) return;
  request++;
  void stopLive();
  useMake.setState({
    replay: null,
    made: null,
    picked: null,
    kept: null,
    asking: false,
    keeping: false,
    seen: null,
    seeing: false,
  });
});
