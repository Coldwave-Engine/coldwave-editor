/**
 * Accept as one step of the game's undo stack. The engine writes the run's project file (its
 * `replay` line and checkpoints), the run's pictures that changed, and the game as accepted,
 * which it keeps beside the run's file to play a failing test against (`frost test --write`:
 * "kept as accepted in ./.frost/accepted/game"). All of it is noted as it is before the engine
 * writes (`beforeWriting`), so Undo puts the recording back as it was, on disk and in the kept
 * game. While that step is the last one, the card and the bar's Undo say so.
 */
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { useDock } from "./dock";
import { shownTest, testAfterUndo, testGame, useGameTest } from "./gameTest";
import { projectFolder } from "./model";
import { useStudio } from "./store";
import { beforeWriting, onFilesStep, useTrial } from "./trial";

interface Accepted {
  /** The undo stack's step that holds the Accept; null when Undo would not take an Accept back. */
  step: number | null;
  /** The run accepted: its project file, relative to the game's folder. */
  run: string | null;
  /** How many of its pictures the Accept rewrote. */
  shots: number;
}

const none: Accepted = { step: null, run: null, shots: 0 };

export const useAccepted = create<Accepted>(() => none);

/** How deep the undo stack was with the Accept's step on top. */
let depth = -1;
/** The run of the last Accept noted as a step. */
let last: string | null = null;
/** The game's own run, when it was the one accepted last: the card names it "the run". */
let ownAccepted: string | null = null;

/** Whether the run accepted last, `run`, was the game's own. */
export function acceptedOwn(run: string): boolean {
  return ownAccepted === run;
}

// Any other step, an undo or a redo moves the stack: Undo no longer means the Accept.
useTrial.subscribe((now) => {
  if (useAccepted.getState().step !== null && now.undo !== depth) useAccepted.setState(none);
});

/**
 * The pictures a run keeps, relative to the game's folder: `shots/NAME.png` beside the run's
 * file for each shot it names (`shots = [{ name = "title", step = 60 }]`, or `[[shots]]` tables).
 */
export function shotFiles(run: string, text: string): string[] {
  const beside = run.includes("/") ? run.slice(0, run.lastIndexOf("/") + 1) : "";
  const names: string[] = [];
  // Without comments: a line's own, outside its strings.
  const lines = text.split("\n").map((line) => line.replace(/^((?:[^"#]|"[^"]*")*)#.*$/, "$1"));
  const named = (part: string) => {
    for (const found of part.matchAll(/\bname\s*=\s*"([^"]*)"/g)) names.push(found[1]!);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*shots\s*=\s*\[/.test(line)) {
      // The list, to the bracket that closes it.
      let list = line.slice(line.indexOf("[") + 1);
      while (!list.includes("]") && i + 1 < lines.length) list += lines[++i];
      named(list.slice(0, list.includes("]") ? list.indexOf("]") : undefined));
    } else if (/^\s*\[\[shots\]\]\s*$/.test(line)) {
      // A table of its own, to the next table's head.
      while (i + 1 < lines.length && !/^\s*\[/.test(lines[i + 1]!)) named(lines[++i]!.replace(/^\s*(?!name\b).*$/, ""));
    }
  }
  // A shot's name is letters, digits, `-` and `_`: anything else is not a file the engine writes.
  return names.filter((name) => /^[A-Za-z0-9_-]+$/.test(name)).map((name) => `${beside}shots/${name}.png`);
}

/**
 * Where the engine keeps the game as accepted for the run `run`, relative to the game's folder:
 * `.frost/accepted/NAME` beside the run's file, NAME the file's name without `.toml` (engine r185).
 */
export function acceptedPlace(run: string): string {
  const cut = run.lastIndexOf("/") + 1;
  return `${run.slice(0, cut)}.frost/accepted/${run.slice(cut).replace(/\.toml$/, "")}`;
}

/**
 * The files of the game as accepted that an Accept writes over: its list (`manifest.json`,
 * also when it is not there yet: Undo then takes it away, and nothing is accepted again) and
 * each text file kept beside it now. An Accept over a game already kept as accepted also sets
 * that one aside, in `NAME.before` under the same names (engine r185): those are noted too,
 * there yet or not, with whatever an earlier Accept set aside there, so Undo leaves the folder
 * as it was to the byte. A first Accept, with nothing kept as accepted, writes copies the
 * engine names as it writes them: the highest folder of `.frost/accepted/NAME` that is not there
 * yet is noted whole (its path ends in a slash), so Undo takes it away with all of them.
 */
async function acceptedFiles(folder: string, run: string): Promise<string[]> {
  const place = acceptedPlace(run);
  const aside = `${place}.before`;
  const names = async (at: string) =>
    (await call(commands.fsReadDir(`${folder}/${at}/files`)).catch(() => []))
      .filter((entry) => entry.kind === "file")
      .map((entry) => entry.name);
  const kept = await names(place);
  if (kept.length === 0) {
    const there = (at: string) =>
      call(commands.fsReadDir(`${folder}/${at}`)).then(
        () => true,
        () => false,
      );
    const base = place.slice(0, place.lastIndexOf(".frost/"));
    for (const at of [`${base}.frost`, `${base}.frost/accepted`, place]) if (!(await there(at))) return [`${at}/`];
    return [`${place}/manifest.json`];
  }
  const before = new Set([...kept, ...(await names(aside))]);
  return [
    `${place}/manifest.json`,
    ...kept.map((name) => `${place}/files/${name}`),
    `${aside}/manifest.json`,
    ...[...before].map((name) => `${aside}/files/${name}`),
  ];
}

/**
 * The person's Accept of the run `run`: what the game comes to now becomes what that run holds
 * it to. Its files are noted first, as one step Undo takes back. `take` is the second word an
 * engine that holds a run's kept pictures back waits for (r375): those that changed are written
 * over too.
 */
export async function acceptRun(run: string, take = false): Promise<void> {
  const { project } = useStudio.getState();
  if (!project || useGameTest.getState().running) return;
  useAccepted.setState(none);
  const shown = shownTest();
  ownAccepted = shown?.own && shown.run === run ? run : null;
  const folder = projectFolder(project);
  let step: number | null = null;
  let shots: string[] = [];
  try {
    shots = shotFiles(run, await call(commands.fsReadText(`${folder}/${run}`)));
    step = await beforeWriting(
      [run, ...shots, ...shots.flatMap(besideShot), ...(await acceptedFiles(folder, run))],
      "accepted",
    );
  } catch {
    // Not noted: the Accept goes on, and nothing says Undo would take it back.
  }
  await testGame(run, take);
  const wrote = useGameTest.getState().result?.accepted;
  // Accepted while another run still differs: the Tests panel opens on them, where each one is.
  const after = useGameTest.getState().result;
  if (wrote?.run === run && after && !after.passed && after.run !== run) useDock.setState({ panel: "tests" });
  // Only an Accept that wrote, and wrote no picture that was not noted, is what Undo puts back.
  if (step === null || wrote?.run !== run || wrote.shots > shots.length) return;
  // And only when the game as accepted is where it was noted: an engine that keeps it elsewhere
  // would leave it as the Accept made it.
  const listed = await call(commands.fsReadText(`${folder}/${acceptedPlace(run)}/manifest.json`)).catch(() => null);
  if (listed === null || useGameTest.getState().result?.accepted !== wrote) return;
  depth = useTrial.getState().undo;
  last = run;
  useAccepted.setState({ step, run, shots: wrote.shots });
}

/** What an engine writes beside a kept picture that changed: what changed, and the frame now. */
function besideShot(picture: string): string[] {
  const name = picture.replace(/\.png$/, "");
  return [`${name}.diff.png`, `${name}.new.png`];
}

/** Takes the kept pictures the last Accept left as they were (`accepted.held`). */
export async function takePictures(): Promise<void> {
  const accepted = useGameTest.getState().result?.accepted;
  if (accepted?.held?.length) await acceptRun(accepted.run, true);
}

/** Opens each of those pictures in the viewer: the frame now, then the kept one, then what changed. */
export async function lookAtHeld(): Promise<void> {
  const held = useGameTest.getState().result?.accepted?.held ?? [];
  const list = held.flatMap((picture) => {
    const [diff, now] = besideShot(picture);
    return [now!, picture, diff!];
  });
  if (list.length) await executeAction("studio.assets.open", { path: list[0], list });
}

/** Accept, of the run on screen (the game's own, or the test pressed in the Tests panel). */
export function acceptShown(): Promise<void> {
  const run = shownTest()?.run;
  return run ? acceptRun(run) : testGame();
}

// The Accept's files put back by Undo, or written again by Redo: the run is tested as it is now.
onFilesStep((files) => {
  if (last !== null && files.includes(last)) testAfterUndo();
});
