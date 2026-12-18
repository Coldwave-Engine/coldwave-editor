/**
 * Make by hand (Gen frame 13), the same Make on a computer with no connection at all: a file
 * chosen or dropped, a picture drawn here, a sound recorded from the microphone. What came in
 * comes straight into the game, as Bring in does, with a note that says it is yours (one step Undo
 * takes away, with the note), and is shown as it came: a sheet sliced into cells by the gaps
 * between its frames, its frames named, its colours checked against the game's, a sound's length
 * and peak.
 * Nothing here reaches a service.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { open } from "@/platform/dialog";
import { tx } from "@/platform/i18n";
import { toBase64 } from "@/platform/base64";
import { cameFrom, loadLibrary, pickFile, useLibrary } from "../library";
import { errorText, projectFolder } from "../model";
import { broughtFrom, readSources, useSources } from "../notes";
import { useStudio } from "../store";
import { useAssetsMode } from "../assetsMode";
import { useDock } from "../dock";
import { beforeWriting, onFilesStep } from "../trial";
import {
  type Cell,
  checkColours,
  clockNow,
  frameNames,
  handExtensions,
  handNote,
  hashOf,
  sliceByGaps,
  soundFacts,
  wavOf,
} from "./handModel";
import { placeFor, useMake } from "./makeStore";
import { fileKindOf } from "./makeKinds";

/** What came in by hand, before it is kept. */
export interface Came {
  /** The file's own name, which names it in the game when nothing is picked. */
  name: string;
  /** Where it is on this computer, when it was chosen or dropped; else its bytes. */
  from: string | null;
  bytes: Uint8Array | null;
  /** How it came, as the note says it: "drawn here", "recorded here", or the folder it was in. */
  made: string;
  /** A picture to show it by. */
  url: string | null;
  size: [number, number] | null;
  cells: Cell[];
  cell: [number, number] | null;
  /** The game's colours it uses, and those it does not. */
  colours: { all: string[]; ours: number; others: string[] } | null;
  /** A sound's length, peak and trimmed silence, in seconds. */
  sound: { seconds: number; peak: number; trimmed: number } | null;
}

export const useHand = create<{
  came: Came | null;
  /** The frames' names as typed ("walk 4, spit 2"); each cell gets one. */
  frames: string;
  /** The drawing open, at its cell size and frame count. */
  drawing: { cell: [number, number]; count: number } | null;
  recording: boolean;
  keeping: boolean;
  kept: string | null;
  problem: string | null;
}>(() => ({
  came: null,
  frames: "",
  drawing: null,
  recording: false,
  keeping: false,
  kept: null,
  problem: null,
}));

/** The most of a file read back, for a sound's facts or a kept file's hash: 64 MB. */
const MOST = 64 * 1024 * 1024;

/** The frames' names as Make's ask says them, until the person types their own. */
const framesFor = () => useHand.getState().frames || useMake.getState().frames;

const nameOf = (path: string) => path.replace(/^.*[\\/]/, "");

/** A picture's pixels, from a URL the window can draw. */
function pixelsAt(url: string): Promise<{ data: Uint8ClampedArray; w: number; h: number } | null> {
  return new Promise((done) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
      const pen = canvas.getContext("2d");
      if (!pen) return done(null);
      pen.drawImage(image, 0, 0);
      done({ data: pen.getImageData(0, 0, canvas.width, canvas.height).data, w: canvas.width, h: canvas.height });
    };
    image.onerror = () => done(null);
    image.src = url;
  });
}

/** What a picture came in as: sliced by its gaps (or the cells it was drawn in), its colours checked. */
async function seePicture(came: Came, drawn?: Cell[]): Promise<Came> {
  const pixels = came.url ? await pixelsAt(came.url) : null;
  if (!pixels) return came;
  const sliced = drawn
    ? { cells: drawn, cell: [drawn[0]!.w, drawn[0]!.h] as [number, number] }
    : sliceByGaps(pixels.data, pixels.w, pixels.h);
  const kind = fileKindOf(useMake.getState().kind);
  const checked = checkColours(pixels.data, useMake.getState().palette ?? []);
  return {
    ...came,
    size: [pixels.w, pixels.h],
    cells: kind === "picture" ? [] : sliced.cells,
    cell: kind === "picture" ? null : sliced.cell,
    colours: { all: checked.colours, ours: checked.ours, others: checked.others },
  };
}

/** A sound's facts, from its bytes. */
async function hearSound(bytes: Uint8Array): Promise<Came["sound"]> {
  try {
    const context = new OfflineAudioContext(1, 1, 44100);
    const audio = await context.decodeAudioData(bytes.slice().buffer as ArrayBuffer);
    const facts = soundFacts(audio.getChannelData(0), audio.sampleRate);
    return { seconds: facts.seconds, peak: facts.peak, trimmed: facts.trimmed };
  } catch {
    return null;
  }
}

function bytesOf(base64: string): Uint8Array {
  const text = atob(base64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function mimeOf(name: string): string {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return ext === "wav" ? "audio/wav" : ext === "ogg" ? "audio/ogg" : ext === "mp3" ? "audio/mpeg" : `image/${ext}`;
}

/** Whether a file's ending is one of the kind Make is on; if not, it is said. */
function fits(name: string): boolean {
  const ways = handExtensions(useMake.getState().kind);
  if (ways.includes(name.slice(name.lastIndexOf(".") + 1).toLowerCase())) return true;
  const kinds = ways.join(", ");
  useHand.setState({ problem: tx`${name} is not one of these: ${kinds}` });
  return false;
}

/** A file came in, from this computer (chosen or dropped), shown before it is kept. */
export async function takeFile(path: string): Promise<void> {
  const kind = fileKindOf(useMake.getState().kind);
  const name = nameOf(path);
  if (!fits(name)) return;
  let came: Came = {
    name,
    from: path,
    bytes: null,
    made: broughtFrom(path),
    url: null,
    size: null,
    cells: [],
    cell: null,
    colours: null,
    sound: null,
  };
  try {
    if (kind === "sound") {
      // Its facts when it can be read; else it comes in without them.
      const read = await Promise.resolve(call(commands.fsReadRange(path, 0, MOST))).catch(() => null);
      came = { ...came, sound: read ? await hearSound(bytesOf(read.data)) : null };
    } else if (kind !== "model" && kind !== "font") {
      came = await seePicture({ ...came, url: await call(commands.fsReadImage(path)) });
    }
  } catch (e) {
    useHand.setState({ problem: errorText(e) });
    return;
  }
  await cameIn(came);
}

/** A file came in as bytes: drawn here, recorded here, or dropped from the browser. */
export async function takeBytes(name: string, bytes: Uint8Array, made: string, drawn?: Cell[]): Promise<void> {
  const kind = fileKindOf(useMake.getState().kind);
  if (!fits(name)) return;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeOf(name) }));
  let came: Came = {
    name,
    from: null,
    bytes,
    made,
    url,
    size: null,
    cells: [],
    cell: null,
    colours: null,
    sound: null,
  };
  if (kind === "sound") came = { ...came, sound: await hearSound(bytes) };
  else if (kind !== "model" && kind !== "font") came = await seePicture(came, drawn);
  await cameIn(came);
}

/**
 * What came in is the person's own, so it comes straight into the game as Bring in does (Gen
 * frame 13): copied in with its note, one undo step, and then shown as it came: its cells, its
 * frames' names, its colours against the game's, where it came from.
 */
async function cameIn(came: Came): Promise<void> {
  useHand.setState({ came, kept: null, problem: null, drawing: null, frames: framesFor() });
  const { entities, selection } = useStudio.getState();
  await keepHand(entities.find((e) => e.id === selection)?.name ?? null);
}

/** Whether a file dropped on the window comes in by hand: Assets is on Make, with no tries out. */
export function makeTakesDrop(): boolean {
  const { made, asking, keeping, replay } = useMake.getState();
  return (
    useDock.getState().panel === "assets" &&
    useAssetsMode.getState().mode === "make" &&
    !made &&
    !asking &&
    !keeping &&
    !replay
  );
}

/** Choose a file: the system's chooser, for the kind Make is on. */
export async function chooseFile(paths?: readonly string[]): Promise<void> {
  const kind = useMake.getState().kind;
  const chosen =
    paths ??
    ((await open({
      multiple: false,
      title: tx("Choose a file you made"),
      filters: [{ name: tx("Files of this kind"), extensions: handExtensions(kind) }],
    }).catch(() => null)) as string | string[] | null);
  const path = Array.isArray(chosen) ? chosen[0] : chosen;
  if (path) await takeFile(path);
}

/** Draw it here: a blank sheet of `count` cells, a frame each, in the game's colours. */
export function startDrawing(): void {
  const { cell, frames } = useMake.getState();
  const kind = fileKindOf(useMake.getState().kind);
  const said = useHand.getState().frames || frames;
  const count = kind === "picture" ? 1 : Math.min(12, countOf(said) || 4);
  useHand.setState({
    drawing: { cell: kind === "picture" ? [32, 32] : cell, count },
    came: null,
    kept: null,
    problem: null,
  });
}

/** How many frames "walk 4, spit 2" names: 6. */
function countOf(said: string): number {
  let n = 0;
  for (const group of said.split(/[,·]/)) {
    const m = /(\d+)\s*$/.exec(group.trim());
    if (group.trim()) n += m ? Number(m[1]) : 1;
  }
  return n;
}

let recorder: MediaRecorder | null = null;

/** Record a sound from the microphone; Stop ends it and it comes in, its silence trimmed. */
export async function startRecording(): Promise<void> {
  if (recorder) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const parts: Blob[] = [];
    const taking = new MediaRecorder(stream);
    recorder = taking;
    taking.ondataavailable = (e) => parts.push(e.data);
    taking.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      void (async () => {
        try {
          const raw = new Uint8Array(await new Blob(parts).arrayBuffer());
          const context = new OfflineAudioContext(1, 1, 44100);
          const audio = await context.decodeAudioData(raw.buffer as ArrayBuffer);
          const facts = soundFacts(audio.getChannelData(0), audio.sampleRate);
          await takeBytes("recording.wav", wavOf(facts.samples, audio.sampleRate), "recorded here");
        } catch (e) {
          const why = errorText(e);
          useHand.setState({ problem: tx`The recording could not be read: ${why}` });
        }
      })();
    };
    taking.start();
    useHand.setState({ recording: true, came: null, kept: null, problem: null, drawing: null });
  } catch (e) {
    recorder = null;
    const why = errorText(e);
    useHand.setState({ recording: false, problem: tx`The microphone could not be opened: ${why}` });
  }
}

export function stopRecording(): void {
  const taking = recorder;
  recorder = null;
  useHand.setState({ recording: false });
  if (taking && taking.state !== "inactive") taking.stop();
}

/** The drawing or recording is let go, and what came in is no longer shown; nothing is written. */
export function dropHand(): void {
  const { came } = useHand.getState();
  if (came?.url?.startsWith("blob:")) URL.revokeObjectURL(came.url);
  stopRecording();
  useHand.setState({ came: null, drawing: null, problem: null });
}

let heard = false;

/** Undone, what came in is out of the game again, and no longer shown: listened for from the first keep. */
function hearUndo(): void {
  if (heard) return;
  heard = true;
  onFilesStep((files, undone) => {
    const { kept } = useHand.getState();
    if (undone && kept && files.includes(kept)) useHand.setState({ came: null, kept: null });
  });
}

/** Keeps what came in, in the game, with its note: one step Undo takes away with the note. */
async function keepHand(forWhat: string | null): Promise<void> {
  const { came, keeping, frames } = useHand.getState();
  const project = useStudio.getState().project;
  if (!came || !project || keeping) return;
  const kind = fileKindOf(useMake.getState().kind);
  useHand.setState({ keeping: true, problem: null });
  hearUndo();
  const root = projectFolder(project);
  const taken = new Set([
    ...(useLibrary.getState().files ?? []).map((f) => f.path),
    ...Object.keys(useSources.getState().notes),
  ]);
  const stem = forWhat ?? came.name.replace(/\.[^.]*$/, "");
  const path = placeFor(came.name, useMake.getState().kind, stem, "", taken);
  try {
    const step = await beforeWriting([path, `${path}.from.toml`], "made");
    let bytes = came.bytes;
    if (came.from) {
      await call(commands.fsCopy(came.from, `${root}/${path}`));
      // The file as it came, for its note's hash; a file that cannot be read again has none.
      bytes = await Promise.resolve(call(commands.fsReadRange(`${root}/${path}`, 0, MOST)))
        .then((read) => bytesOf(read.data))
        .catch(() => null);
    } else if (bytes) {
      await call(commands.fsCreateFileBytes(`${root}/${path}`, toBase64(bytes)));
    }
    const sheet = kind === "sheet" || kind === "tileset";
    const note = handNote({
      made: came.made,
      cell: sheet ? came.cell : null,
      frames: kind === "sheet" ? frameNames(frames, came.cells.length) : [],
      colours: came.colours?.all ?? [],
      kept: clockNow(),
      came: bytes ? await hashOf(bytes) : "",
    });
    await call(commands.fsCreateFileBytes(`${root}/${path}.from.toml`, toBase64(new TextEncoder().encode(note))));
    useHand.setState({ kept: path, keeping: false });
    // Said under the browser as Bring in says it, with the Undo of the step that took it in.
    const name = path.replace(/^.*\//, "");
    const where = path.slice(0, path.lastIndexOf("/") + 1);
    const how = came.from
      ? tx`${name} came in from ${cameFrom(came.from)}: copied to ${where}`
      : tx`${name} was made here: written to ${where}`;
    const [w, h] = came.cell ?? [0, 0];
    const cells = came.cells.length;
    const found = cells > 1 ? `, ${tx`${cells} frames of ${w} × ${h} found`}` : "";
    useLibrary.setState({ came: { paths: [path], said: `${how}${found}`, step }, problem: null });
    await loadLibrary();
    pickFile(path);
    await readSources();
  } catch (e) {
    const why = errorText(e);
    const name = came.name;
    useHand.setState({ keeping: false, problem: tx`${name} was not kept: ${why}` });
  }
}

// Another game, another kind: what came in for this one goes.
useStudio.subscribe((now, was) => {
  if (now.project !== was.project) dropHand();
});
useMake.subscribe((now, was) => {
  if (now.kind !== was.kind) {
    dropHand();
    useHand.setState({ kept: null });
  }
});
