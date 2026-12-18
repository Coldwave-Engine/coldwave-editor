/**
 * The assets browser's state: the game's files read from its folder (with the project file,
 * its scenes and its scripts as text, to know what each file is and what uses it), where the
 * browser looks (a folder, a kind, or what nothing uses), its order and its view, the file
 * picked, and files brought in from outside: copied into the game's folder, one press to take
 * them out again.
 */
import { create } from "zustand";
import { call, commands, type FileEntry } from "@/platform/ipc";
import { open } from "@/platform/dialog";
import { tx } from "@/platform/i18n";
import { projectFolder } from "./model";
import { broughtFrom } from "./notes";
import { useStudio } from "./store";
import { beforeWriting, moveStep } from "./trial";
import { sheet } from "./sheets";
import {
  assetKind,
  codeKind,
  leftOut,
  framesByGaps,
  cookedKind,
  isAsset,
  isFont,
  isPicture,
  isSound,
  kindOf,
  scenesOf,
  sortFiles,
  usesOf,
  type FileKind,
  type GameFile,
  type SortBy,
  type Use,
} from "./gameFiles";

export type Place = { folder: string } | { kind: FileKind } | { unused: true };

interface Library {
  /** The project file the files are of. */
  of: string | null;
  files: GameFile[] | null;
  /** What each file is to the assets views (`assetKind`). */
  kinds: Record<string, FileKind | null>;
  /** What each file is to the game, whole: Code's list of the game's files reads it. */
  codeKinds: Record<string, FileKind | null>;
  uses: Record<string, Use[]>;
  /** The project file and the scenes it names, as paths in the game's folder. */
  project: string;
  scenes: string[];
  /** The project file, its scenes and its scripts as text, by their paths in the game's folder. */
  texts: Record<string, string>;
  place: Place;
  sort: SortBy;
  view: "pictures" | "list";
  picked: string | null;
  /** Files brought in last, as paths in the game's folder, and the words said about them. */
  /** What came in last: its paths, what the line under the files says, and its undo step. */
  came: { paths: string[]; said: string; step: number | null } | null;
  problem: string | null;
}

const empty: Library = {
  of: null,
  files: null,
  kinds: {},
  codeKinds: {},
  uses: {},
  project: "game.toml",
  scenes: [],
  texts: {},
  place: { folder: "" },
  sort: "changed",
  view: "pictures",
  picked: null,
  came: null,
  problem: null,
};

export const useLibrary = create<Library>(() => empty);
const set = useLibrary.setState;

/** How deep under the game's folder files are looked for, and how many at most. */
const DEPTH = 4;
const MOST = 2000;
/** Text files larger than this are not read to know what they use. */
const READ_AT_MOST = 400_000;

/** Every file under `root`, by its path in it. */
export async function listFiles(root: string, read: (path: string) => Promise<FileEntry[]>): Promise<GameFile[]> {
  const found: GameFile[] = [];
  const walk = async (folder: string, under: string, depth: number) => {
    const entries = await read(folder).catch(() => [] as FileEntry[]);
    for (const e of entries) {
      if (found.length >= MOST || e.hidden || e.ignored || leftOut(e.name, under)) continue;
      const path = under ? `${under}/${e.name}` : e.name;
      if (e.kind === "dir") {
        // oxlint-disable-next-line no-await-in-loop -- the walk reads one folder at a time, which keeps its load on the host bounded
        if (depth < DEPTH) await walk(`${folder}/${e.name}`, path, depth + 1);
        continue;
      }
      if (e.kind !== "file") continue;
      found.push({ path, name: e.name, folder: under, size: e.size, changed: e.mtimeMs });
    }
  };
  await walk(root, "", 0);
  return found;
}

/** Reads the game's files again, and what each is and what uses it. */
export async function loadLibrary(): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return set(empty);
  const root = projectFolder(project);
  const files = await listFiles(root, (path) => call(commands.fsReadDir(path)));
  const projectName = project.replace(/^.*[\\/]/, "");
  const text = async (path: string) => call(commands.fsReadText(`${root}/${path}`)).catch(() => "");
  const projectText = await text(projectName);
  const scenes = scenesOf(projectText);
  const texts: Record<string, string> = { [projectName]: projectText };
  await Promise.all(
    files
      // The scenes and scripts for what uses what; the top's other .toml files for which are tests.
      .filter((f) => f.size < READ_AT_MOST && (scenes.includes(f.path) || /\.luau$|^[^/]+\.toml$/.test(f.path)))
      .map(async (f) => (texts[f.path] = await text(f.path))),
  );
  const kinds: Record<string, FileKind | null> = {};
  const codeKinds: Record<string, FileKind | null> = {};
  const uses: Record<string, Use[]> = {};
  for (const f of files) {
    const kind = kindOf(f.path, texts, projectName, scenes);
    kinds[f.path] = cookedKind(f.path) ?? assetKind(kind);
    codeKinds[f.path] = codeKind(f.path, kind, texts[f.path]);
    if (isAsset(f.path) || kinds[f.path]) uses[f.path] = usesOf(f.path, texts, projectName, scenes);
  }
  // Still the same game: another may have opened while this one was read.
  if (useStudio.getState().project !== project) return;
  const was = useLibrary.getState();
  set({
    of: project,
    files,
    kinds,
    codeKinds,
    uses,
    project: projectName,
    scenes,
    texts,
    picked: was.of === project && was.picked && files.some((f) => f.path === was.picked) ? was.picked : null,
    ...(was.of === project ? null : { place: empty.place, came: null }),
  });
}

/** The files the browser shows where it looks, in its order. */
export function shownFiles(state: Library): GameFile[] {
  const { files, place, kinds, uses, sort } = state;
  if (!files) return [];
  const here = files.filter((f) =>
    "folder" in place
      ? place.folder === "" || f.folder === place.folder || f.folder.startsWith(`${place.folder}/`)
      : "kind" in place
        ? kinds[f.path] === place.kind
        : isAsset(f.path) && !uses[f.path]?.length,
  );
  return sortFiles(here, sort, new Map(Object.entries(kinds)));
}

export function showPlace(place: Place) {
  set({ place });
}

export function sortLibrary(sort: SortBy) {
  set({ sort });
}

export function viewLibrary(view: "pictures" | "list") {
  set({ view });
}

/** The file the inspector shows; null gives the inspector back to the picked thing. */
export function pickFile(path: string | null) {
  set({ picked: path });
}

/** Where a file brought in goes: pictures to art/, sounds to sounds/, fonts to fonts/, when the game has those. */
export function homeFor(name: string, folders: ReadonlySet<string>): string {
  const wanted = isPicture(name) ? "art" : isSound(name) ? "sounds" : isFont(name) ? "fonts" : "";
  return wanted && folders.has(wanted) ? wanted : "";
}

/** How many times files were brought in: the left column's Assets tab reads its files again when it moves. */
export const useBrought = create<{ times: number }>(() => ({ times: 0 }));

/**
 * Where each chosen file goes (where its kind lives), and which are left out because a file of
 * that name is already there: nothing is written that the person did not name. Pure.
 */
export function bringPlan(
  chosen: readonly string[],
  files: readonly { path: string; folder: string }[],
): { copy: { from: string; path: string }[]; kept: string[] } {
  const folders = new Set(files.map((f) => f.folder));
  const taken = new Set(files.map((f) => f.path));
  const copy: { from: string; path: string }[] = [];
  const kept: string[] = [];
  for (const from of chosen) {
    const name = from.replace(/^.*[\\/]/, "");
    const folder = homeFor(name, folders);
    const path = folder ? `${folder}/${name}` : name;
    if (taken.has(path)) kept.push(path);
    else {
      taken.add(path);
      copy.push({ from, path });
    }
  }
  return { copy, kept };
}

/**
 * Copies files from outside into the game's folder, each where its kind lives, and says so.
 * With no paths, asks for them. Pictures, sounds and fonts only: what else would be dropped is
 * not the game's.
 */
export async function bringIn(paths?: readonly string[]): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return;
  const chosen =
    paths ??
    ((await open({
      multiple: true,
      title: tx("Bring files into the game"),
      filters: [
        {
          name: tx("Pictures, sounds and fonts"),
          extensions: [
            "png",
            "jpg",
            "jpeg",
            "gif",
            "webp",
            "bmp",
            "ogg",
            "wav",
            "mp3",
            "flac",
            "ttf",
            "otf",
            "woff",
            "woff2",
          ],
        },
      ],
    }).catch(() => null)) as string[] | null);
  const wanted = (chosen ?? []).filter((p) => isAsset(p));
  if (!wanted.length) return;
  const root = projectFolder(project);
  if (!useLibrary.getState().files) await loadLibrary();
  const { copy, kept } = bringPlan(wanted, useLibrary.getState().files ?? []);
  // A name already in the game is left as it is, and said.
  const names = kept.join(", ");
  const left = kept.length ? tx`Already in the game, left as it is: ${names}` : null;
  const copied: string[] = [];
  let problem = left;
  // One step of the game's undo stack, noted before the first copy: ⌘Z takes the files out.
  // The step holds each file and its source note (`X.from.toml`), so ⌘Z takes both out.
  const step = copy.length
    ? await beforeWriting(
        copy.flatMap((c) => [c.path, `${c.path}.from.toml`]),
        "brought",
      ).catch(() => null)
    : null;
  const now = new Date();
  const at = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${now.toTimeString().slice(0, 8)}`;
  for (const { from, path } of copy) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- copies one file at a time, each noted before the next, so a failure says how far it came
      await call(commands.fsCopy(from, `${root}/${path}`));
      copied.push(path);
      // Where it came from, written beside it as the engine reads a note (assets.from): brought, from
      // the folder it was in, as it came. A note there already is kept.
      // oxlint-disable-next-line no-await-in-loop -- copies one file at a time, each noted before the next, so a failure says how far it came
      await Promise.resolve(call(commands.engineBringNote(path, broughtFrom(from), at))).catch(() => null);
    } catch (e) {
      const name = path.replace(/^.*\//, "");
      const why = String((e as { message?: string })?.message ?? e);
      problem = tx`${name} could not be copied: ${why}`;
    }
  }
  useBrought.setState((s) => ({ times: s.times + 1 }));
  if (!copied.length) {
    set({ problem });
    return;
  }
  const first = copied[0]!;
  const where = first.includes("/") ? first.slice(0, first.lastIndexOf("/") + 1) : tx("the game's folder");
  const name = first.replace(/^.*\//, "");
  const count = copied.length;
  const from = cameFrom(wanted[0]!);
  const frames = count === 1 && isPicture(first) ? await framesOf(`${root}/${first}`) : null;
  const found = frames && frames.count > 1 ? `, ${tx`${frames.count} frames of ${frames.w} × ${frames.h} found`}` : "";
  const said =
    count === 1
      ? `${tx`${name} came in from ${from}: copied to ${where}`}${found}`
      : tx`${count} files came in from ${from}: copied to ${where}`;
  // What came in is said with its Undo; a name left out is said after it.
  const all = problem ? `${said}. ${problem}` : said;
  set({ came: { paths: copied, said: all, step }, problem: null, picked: first, place: { folder: "" } });
  await loadLibrary();
}

/** Where a file came from, as a person says it: "the desktop", else its folder's name. */
export function cameFrom(path: string): string {
  const folder = path.replace(/[\\/][^\\/]*$/, "").replace(/^.*[\\/]/, "");
  return /^desktop$/i.test(folder) ? tx("the desktop") : folder || tx("outside");
}

/** The frames of a picture found by the gaps between them: how many, and the first one's size. */
async function framesOf(path: string): Promise<{ count: number; w: number; h: number } | null> {
  const image = await sheet(path);
  if (!image || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
  const pen = canvas.getContext("2d");
  if (!pen) return null;
  pen.drawImage(image, 0, 0);
  const frames = framesByGaps(pen.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  return frames[0] ? { count: frames.length, w: frames[0].w, h: canvas.height } : null;
}

/**
 * The part of a sheet one sprite of it shows: the cell a scene's sprite cuts from it
 * (`src_w`, `src_h`), else its first frame found by the gaps. Null for a picture that is
 * not a sheet: a sprite of it shows all of it.
 */
export async function firstCell(path: string): Promise<{ x: number; y: number; w: number; h: number } | null> {
  const { kinds, uses } = useLibrary.getState();
  const project = useStudio.getState().project;
  if (kinds[path] !== "sheet" || !project) return null;
  const root = projectFolder(project);
  const use = uses[path]?.find((u) => u.what === "thing");
  if (use) {
    const line =
      (await call(commands.fsReadText(`${root}/${use.file}`)).catch(() => "")).split("\n")[use.line - 1] ?? "";
    const [w, h] = [/\bsrc_w\s*=\s*(\d+)/.exec(line)?.[1], /\bsrc_h\s*=\s*(\d+)/.exec(line)?.[1]];
    if (w && h) return { x: 0, y: 0, w: +w, h: +h };
  }
  const image = await sheet(`${root}/${path}`);
  if (!image || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
  const pen = canvas.getContext("2d");
  if (!pen) return null;
  pen.drawImage(image, 0, 0);
  const first = framesByGaps(pen.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)[0];
  return first ? { x: first.x, y: 0, w: first.w, h: canvas.height } : null;
}

/** Takes the files brought in last out of the game's folder again. */
export async function undoBringIn(): Promise<void> {
  const { came } = useLibrary.getState();
  const project = useStudio.getState().project;
  if (!came || !project) return;
  // The bring-in is a step of the game's undo stack: while it is the next to undo, Undo is ⌘Z's.
  if (came.step !== null) {
    const next = await call(commands.engineSteps()).catch(() => null);
    if (next?.step === came.step) await moveStep("undo", true);
    // Since then ⌘Z moved on: this Undo is no longer the next one, and it goes.
    else set({ came: null });
    return;
  }
  // An engine that cannot note the step: the copies are taken out as they were made.
  const root = projectFolder(project);
  // oxlint-disable-next-line no-await-in-loop -- the copies are taken out one at a time, in the order they were made
  for (const path of came.paths) await call(commands.fsDelete(`${root}/${path}`)).catch(() => undefined);
  set({ came: null, picked: null });
  await loadLibrary();
}

/** Told of an undo or redo of files the editor wrote: what came in goes or comes back, as the folder says. */
export function onFilesMoved(_files: readonly string[], undone: boolean): void {
  if (undone) set({ came: null, picked: null });
  useBrought.setState((s) => ({ times: s.times + 1 }));
  void loadLibrary();
}

/** A thing picked in the game takes the inspector back from a file. */
export function installLibrary(): () => void {
  return useStudio.subscribe((s, was) => {
    if (s.selection !== was.selection && s.selection) set({ picked: null });
    if (s.project !== was.project) set({ ...empty });
  });
}
