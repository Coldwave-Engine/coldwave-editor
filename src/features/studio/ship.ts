/**
 * The game away from the editor's picture: played in the engine's own window or in a
 * browser, and exported for this computer or for the web. Each is a run of the engine tool
 * beside the served game (`frost dev`, `frost test`, `frost export`); what it printed and how it
 * ended are kept here in its own words, and nothing is said that it did not say.
 */
import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import { onEditorEvent } from "@/editor/api";
import {
  call,
  commands,
  onIdeEvent,
  type EngineCosts,
  type EngineExportTarget,
  type EngineExported,
  type EngineRunEnd,
  type EngineRunEvent,
  type EngineRunKind,
  type EngineTest,
  type EngineToolNote,
  type EngineWebField,
  type EngineWebPage,
} from "@/platform/ipc";
import { currentEngineSettings } from "@/platform/engineSettings";
import { choosePath } from "@/platform/choosePath";
import { revealInFileManager } from "@/platform/fileManager";
import { openExternalUrl } from "@/platform/openUrl";
import { tx } from "@/platform/i18n";
import { notifications } from "@/workbench/contributions";
import { errorText, projectFolder, relativeTo } from "./model";
import { testGame, useGameTest } from "./gameTest";
import { useStudio } from "./store";
import { refreshSteps } from "./trial";
import { writingScene } from "./tweaks";

export type Target = EngineExportTarget;

/** The game played away from the picture: in the engine's window, or served to a browser. */
export interface Away {
  /** Which press this is: a newer press of the same play ends this one. */
  id: number;
  /** Until the engine says the game is ready. */
  ready: boolean;
  /** Where a browser opens the game. */
  url: string | null;
  /** The last export for the web, served as it was written, rather than the game served afresh. */
  exported: boolean;
}

export type ExportPhase = "testing" | "exporting" | "exported" | "held" | "refused" | "stopped";

/** One press of Export, from the checks to what the engine wrote. */
export interface ExportRun {
  /** Which press this is: a newer press of Export for the target replaces this one. */
  id: number;
  target: Target;
  /**
   * `testing`: the game's own test runs; `exporting`: the engine writes the folder;
   * `exported`; `held`: a check failed and the person has not said to go on; `refused`: the
   * engine did not export, in its words; `stopped` from here.
   */
  phase: ExportPhase;
  /** The folder the engine writes into, once it is known; whether it held files before. */
  folder: string | null;
  held: boolean;
  /** Every line the tools printed, the test's and the export's, in order. */
  lines: string[];
  /** The game's own test, as the Test button runs it (`frost test`), before the export. */
  tested: EngineTest | null;
  /** Why the test could not be run, when it could not. */
  untested: string | null;
  /** The engine's check of the files had this many errors when Export was pressed. */
  problems: number;
  /** A check failed and the person said to export all the same. */
  anyway: boolean;
  /** The engine was told to take players of another engine than its own, as the person asked. */
  anyEngine: boolean;
  result: EngineExported | null;
  /** What went wrong on the way that the engine did not say: the tool could not be started. */
  error: string | null;
  /** The folder the person chose, when not the game's own export folder. */
  chosen: string | null;
  /** The engine's options this export was made with. */
  choices: Choices;
  started: number;
  /** How long the export took, measured here, once it is over. */
  took: number | null;
}

/** What the person chose for an export: the engine's own options of `frost export`. */
export interface Choices {
  /** The players are built here with only what the game uses (`--slim`). */
  slim: boolean;
  /** A recording kept in a file of its own goes along (`--recording`). */
  recording: boolean;
}

export const NO_CHOICES: Choices = { slim: false, recording: false };

interface ShipState {
  /** Where the game goes: the target picker, what Export and Play lead with. */
  target: Target;
  /** The export is shown in place of the game. */
  open: boolean;
  window: Away | null;
  browser: Away | null;
  /** The exported player for this computer is running. */
  player: boolean;
  /** The last export of each target. */
  exports: Partial<Record<Target, ExportRun>>;
  /** What is chosen for each target's next export. */
  choices: Record<Target, Choices>;
  /** What the game's files cost a download, as the engine counts them; null when it does not. */
  costs: EngineCosts | null;
  /** When a file of the game last changed (not its exports): an export from before is old. */
  changedAt: number;
  /** How long the game's test took when the checks last ran it, measured here. */
  testTook: number | null;
  /** The page a web export shows while the player downloads, as the project file sets it. */
  page: EngineWebPage | null;
  /**
   * The last time the game did not open away from the picture (in the browser, in a window):
   * what, and why in the product's words. Said calmly in the dock and in the export's own
   * place (`shipSays.ts`, ExportView), never as a red balloon over the composer.
   */
  refused: { web: boolean; title: string; said: string } | null;
}

const fresh = (): Pick<
  ShipState,
  "open" | "window" | "browser" | "player" | "exports" | "costs" | "changedAt" | "testTook" | "page" | "refused"
> => ({
  open: false,
  window: null,
  browser: null,
  player: false,
  exports: {},
  costs: null,
  changedAt: 0,
  testTook: null,
  page: null,
  refused: null,
});

export const useShip = create<ShipState>(() => ({
  target: "desktop",
  choices: { desktop: NO_CHOICES, web: NO_CHOICES },
  ...fresh(),
}));

/** Chooses one of the engine's options for the target's next export. */
export function setChoice(target: Target, choice: keyof Choices, on: boolean) {
  useShip.setState((s) => ({ choices: { ...s.choices, [target]: { ...s.choices[target], [choice]: on } } }));
}

const frostPath = () => currentEngineSettings().frostPath || null;

/** Bumped when the game changes: what a run of the last game answers is dropped. */
let generation = 0;
/** Numbers the presses of Export and Play. */
let presses = 0;
useStudio.subscribe((s, was) => {
  if (s.project === was.project) return;
  generation++;
  useShip.setState(fresh());
});

/** The code of the engine's refusal that `--any-engine` answers: players of another engine. */
export const OTHER_ENGINE = "E0517";

export function setTarget(target: Target) {
  useShip.setState({ target });
}

export function showExport(open?: boolean) {
  const now = open ?? !useShip.getState().open;
  useShip.setState({ open: now });
  if (now) void refreshCosts();
  // The export played in place stops with the view; one opened in the browser goes on.
  else if (useShip.getState().browser?.exported) void stopAway(true);
}

/** Asks the engine what the game's files cost a download, when it counts them. */
export async function refreshCosts(): Promise<void> {
  const mine = generation;
  let costs: EngineCosts | null = null;
  try {
    costs = await call(commands.engineCosts(frostPath()));
  } catch {
    // An engine that cannot be asked counts nothing: the view says so.
  }
  if (mine === generation) useShip.setState({ costs });
}

/** Runs the checks before an export again: the game's test, and what its files cost. */
export async function checkAgain(): Promise<void> {
  const started = Date.now();
  await Promise.all([testedNow().then(() => useShip.setState({ testTook: Date.now() - started })), refreshCosts()]);
}

/** Watches the game's files, so an export made before a change says it is old. */
export function installShip(): () => void {
  const offFiles = onIdeEvent("fsChanged", (e) => {
    for (const path of [...e.created, ...e.modified, ...e.removed]) noteGameChanged(path);
  });
  const offEditor = onEditorEvent((e) => {
    if (e.type === "docSaved") noteGameChanged(e.path);
  });
  return () => {
    offFiles();
    offEditor();
  };
}

/** A file of the game changed: an export made before it is not the game as it is. */
export function noteGameChanged(path: string) {
  const project = useStudio.getState().project;
  const inside = project ? relativeTo(projectFolder(project), path) : null;
  if (inside === null || inside.split("/").some((part) => part.startsWith(".")) || inside.split("/")[0] === "export")
    return;
  useShip.setState({ changedAt: Date.now() });
  // The project file sets the page: what it says now, however it changed.
  if (project && path.replace(/\\/g, "/") === project.replace(/\\/g, "/") && useShip.getState().open)
    void refreshPage();
}

/** Reads the page a web export shows from the project file. */
export async function refreshPage(): Promise<void> {
  const mine = generation;
  let page: EngineWebPage | null = null;
  try {
    page = await call(commands.engineWebPage());
  } catch {
    // A project file that cannot be read sets nothing: the section says the engine's own.
  }
  if (mine === generation) useShip.setState({ page });
}

/**
 * Sets one setting of the page in the project file's `[web]` table, or takes it out (null:
 * the engine's own), as one undoable step. The running game is not loaded again for it.
 */
export async function setPage(field: EngineWebField, value: string | null): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return;
  try {
    const step = await writingScene(project.replace(/\\/g, "/"), () => call(commands.engineSetWebPage(field, value)));
    if (step > 0) void refreshSteps();
  } catch (e) {
    notifications().notify({
      level: "error",
      title: tx("The page was not set"),
      body: errorText(e),
      key: "studio.page",
    });
  }
  await refreshPage();
}

/** The run of this press of Export, while it is the target's last one. */
function ownRun(target: Target, id: number, mine: number): ExportRun | null {
  const run = useShip.getState().exports[target];
  return mine === generation && run?.id === id ? run : null;
}

/** Changes the run of this press of Export, while it is the target's last one. */
function update(target: Target, id: number, mine: number, patch: Partial<ExportRun>) {
  const run = ownRun(target, id, mine);
  if (run) useShip.setState((s) => ({ exports: { ...s.exports, [target]: { ...run, ...patch } } }));
}

function lineChannel(mine: number, take: (event: EngineRunEvent) => void): Channel<EngineRunEvent> {
  const channel = new Channel<EngineRunEvent>();
  channel.onmessage = (event) => {
    if (mine === generation) take(event);
  };
  return channel;
}

/**
 * Exports the game for `target`: the game's own test first and the engine's check of its
 * files, then the export into the game's export folder, or into `folder` when the person
 * chose one. A game that fails a check is held there until the person says to export it
 * all the same (`anyway`); an engine that refused players of another engine exports with
 * them when told to (`anyEngine`).
 */
export async function exportGame(
  target: Target,
  how: { folder?: string | null; anyway?: boolean; anyEngine?: boolean } = {},
): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return;
  const mine = generation;
  const id = ++presses;
  const before = useShip.getState().exports[target];
  // Pressed again, the export goes where the last one went.
  const chosen = how.folder !== undefined ? how.folder : (before?.chosen ?? null);
  const problems = useStudio.getState().check.filter((p) => p.error).length;
  const started = Date.now();
  const run: ExportRun = {
    id,
    target,
    phase: "testing",
    folder: null,
    held: false,
    lines: [],
    tested: null,
    untested: null,
    problems,
    anyway: how.anyway ?? false,
    anyEngine: how.anyEngine ?? false,
    result: null,
    error: null,
    chosen,
    choices: useShip.getState().choices[target],
    started,
    took: null,
  };
  useShip.setState((s) => ({ target, open: true, exports: { ...s.exports, [target]: run } }));
  const patch = (p: Partial<ExportRun>) => update(target, id, mine, p);
  const ended = (p: Partial<ExportRun>) => patch({ ...p, took: Date.now() - started });
  const channel = () =>
    lineChannel(mine, (event) => {
      const now = ownRun(target, id, mine);
      if (!now) return;
      if (event.kind === "line") patch({ lines: [...now.lines, event.text] });
      else if (event.kind === "folder") patch({ folder: event.folder, held: event.held });
    });
  try {
    // The test the Test button runs: its answer is the one the window shows beside it.
    await testedNow();
    useShip.setState({ testTook: Date.now() - started });
    if (ownRun(target, id, mine)?.phase !== "testing") return;
    const { result: tested, failure: untested } = useGameTest.getState();
    patch({ tested, untested });
    if ((!tested?.passed || problems > 0) && !run.anyway) return ended({ phase: "held" });
    patch({ phase: "exporting" });
    const result = await call(
      commands.engineExport(
        frostPath(),
        target,
        chosen,
        run.anyEngine,
        run.choices.slim,
        run.choices.recording,
        channel(),
      ),
    );
    if (!ownRun(target, id, mine)) return;
    ended({
      result,
      folder: result.folder,
      phase: result.exported ? "exported" : result.end.stopped ? "stopped" : "refused",
    });
    sayExport(result);
    void refreshCosts();
    // The web export plays in place in the picture while the export is shown.
    if (result.exported && target === "web" && useShip.getState().open) void playAway(true, true, false);
  } catch (e) {
    ended({ phase: "refused", error: errorText(e) });
  }
}

/** Until the test of the game that runs has ended. */
function testIdle(): Promise<void> {
  return new Promise<void>((done) => {
    const off = useGameTest.subscribe((s) => {
      if (s.running) return;
      off();
      done();
    });
  });
}

/**
 * Runs the game's test, after the one running ends, until it has an answer. An answer made old
 * on its way (the game's files changed meanwhile) is dropped by the Test button's model with
 * nothing shown: the game as it is now is tested again, so the export never reads a test that
 * did not answer as one that failed (export.spec.ts held a passing game so under load).
 */
async function testedNow(): Promise<void> {
  for (let tries = 0; tries < 3; tries++) {
    // Waited for only while one runs, so that a test asked for now starts now.
    // oxlint-disable-next-line no-await-in-loop -- each try waits for a running test to end before it asks for the next
    if (useGameTest.getState().running) await testIdle();
    // oxlint-disable-next-line no-await-in-loop -- each try waits for a running test to end before it asks for the next
    await testGame();
    const { result, failure } = useGameTest.getState();
    if (result || failure || !useStudio.getState().project) return;
  }
}

/** Exports the target to a folder the native chooser asks for. */
export async function exportElsewhere(target: Target): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return;
  const folder = await choosePath({
    directory: true,
    title: target === "web" ? tx("Choose a folder for the web") : tx("Choose a folder for this computer"),
    defaultPath: projectFolder(project),
  });
  if (folder) await exportGame(target, { folder });
}

/**
 * Exports the last export's target again, all the same: past a check that failed, and past
 * the engine's refusal of players of another engine when that was what it refused.
 */
export async function exportAnyway(): Promise<void> {
  const { target, exports } = useShip.getState();
  const last = exports[target];
  if (!last) return exportGame(target);
  const refusedEngine = last.result?.end.refusal?.code === OTHER_ENGINE;
  await exportGame(target, { anyway: true, anyEngine: last.anyEngine || refusedEngine });
}

/** Stops the export of the target that is running: its test, or the engine writing. */
export async function stopExport(): Promise<void> {
  // A test that runs goes on to its end for the Test button; this export does not wait for it.
  const { target, exports } = useShip.getState();
  const run = exports[target];
  if (run?.phase === "testing")
    useShip.setState((s) => ({
      exports: { ...s.exports, [target]: { ...run, phase: "stopped", took: Date.now() - run.started } },
    }));
  await call(commands.engineRunStop("export")).catch(() => false);
}

/** Shows the folder the last export of the target went to. */
export async function showExportFolder(): Promise<void> {
  const { target, exports } = useShip.getState();
  const folder = exports[target]?.result?.exported ? exports[target]?.folder : null;
  if (folder) await revealInFileManager(folder);
}

/** Says where an export went, or why the engine did not export, in its words, while the export is not shown. */
function sayExport(result: EngineExported) {
  if (result.end.stopped || useShip.getState().open) return;
  const place = placeOf(result.folder);
  if (result.exported) notifications().notify({ level: "info", title: tx`Exported to ${place}`, key: "studio.export" });
  else {
    // Calmly, in the export's own place and the dock: never a red balloon over the composer.
    const said = result.end.refusal ? awayWords(result.end.refusal) : tx("The engine did not say why.");
    useShip.setState({ refused: { web: result.target === "web", title: tx("The game was not exported"), said } });
  }
}

/** Tells the person what the engine said when a run of it ended badly, in its words. */
function sayEnd(end: EngineRunEnd, lines: string[], what: string, web: boolean) {
  if (end.stopped || end.code === 0) return;
  const said = end.refusal ? awayWords(end.refusal) : lines.at(-1);
  const body =
    said ?? (end.code === null ? tx("The engine was ended.") : tx`The engine ended with status ${end.code}.`);
  useShip.setState({ refused: { web, title: what, said: body } });
}

/**
 * Why the game did not open away from the picture, in the product's words where the engine's
 * own name a file of its install: E0518, a player built without what the game needs.
 */
export function awayWords(note: EngineToolNote): string {
  if (note.code === "E0518" && /physics3d/.test(note.message))
    return tx("This engine's player for the browser has no 3D physics, so this game cannot play there yet.");
  if (note.code === "E0518")
    return tx("This engine's player cannot play this game: it was built without a part the game needs.");
  return noteText(note);
}

/** An error or warning of the engine with its code, as the engine wrote it. */
export function noteText(note: EngineToolNote): string {
  const message = note.message.charAt(0).toUpperCase() + note.message.slice(1);
  return note.code ? `${note.code}: ${message}` : message;
}

/**
 * Plays the game in the engine's own window, or with `web` in the browser: the engine
 * exports it for the web and serves it, and the browser is opened at its address. Saved
 * scripts reach it as the engine sees them. Pressed again, the game starts over. With
 * `exported`, the browser plays the last export for the web as it was written (`frost play`),
 * or with an engine without that command the game as `frost dev --web` exports it.
 */
export async function playAway(web: boolean, exported = false, inBrowser = true): Promise<void> {
  if (!useStudio.getState().project) return;
  const mine = generation;
  const id = ++presses;
  const lines: string[] = [];
  const now = () => {
    const away = web ? useShip.getState().browser : useShip.getState().window;
    return mine === generation && away?.id === id ? away : null;
  };
  const put = (away: Away | null) => useShip.setState(web ? { browser: away } : { window: away });
  put({ id, ready: false, url: null, exported });
  useShip.setState({ refused: null });
  const channel = lineChannel(mine, (event) => {
    const away = now();
    if (event.kind === "line") {
      lines.push(event.text);
      if (away && !web && !away.ready && /\bready in \d/.test(event.text)) put({ ...away, ready: true });
    } else if (event.kind === "serving" && away) {
      put({ ...away, ready: true, url: event.url });
      if (inBrowser) void openExternalUrl(event.url);
    }
  });
  try {
    const end = await call(
      exported
        ? commands.enginePlayExported(frostPath(), "web", channel)
        : commands.engineDev(frostPath(), web, channel),
    );
    if (!now()) return;
    put(null);
    sayEnd(end, lines, web ? tx("The game did not open in the browser") : tx("The game's window closed"), web);
  } catch (e) {
    if (!now()) return;
    put(null);
    const title = web ? tx("The game did not open in the browser") : tx("The game did not open in a window");
    useShip.setState({ refused: { web, title, said: errorText(e) } });
  }
}

/** Ends the game in the engine's window, or the engine serving it to the browser. */
export async function stopAway(web: boolean): Promise<void> {
  const kind: EngineRunKind = web ? "browser" : "window";
  await call(commands.engineRunStop(kind)).catch(() => false);
}

/** Opens the browser at the game again, while the engine serves it. */
export async function openServed(): Promise<void> {
  const url = useShip.getState().browser?.url;
  if (url) await openExternalUrl(url);
}

/** Starts the player the last export for this computer wrote, as a person who got the folder would. */
export async function playExported(): Promise<void> {
  const mine = generation;
  const lines: string[] = [];
  useShip.setState({ player: true });
  const channel = lineChannel(mine, (event) => {
    if (event.kind === "line") lines.push(event.text);
  });
  try {
    const end = await call(commands.enginePlayExported(frostPath(), "desktop", channel));
    if (mine !== generation) return;
    // Its window closed after the game played: the person closed it, nothing to say. Only a
    // player that never came to play, or that said something went wrong, is worth a word.
    if (!playedThenClosed(lines)) sayEnd(end, lines, tx("The exported game closed"), false);
  } catch (e) {
    if (mine !== generation) return;
    useShip.setState({ refused: { web: false, title: tx("The exported game did not start"), said: errorText(e) } });
  } finally {
    if (mine === generation) useShip.setState({ player: false });
  }
}

/**
 * The player said it was playing ("frost_player: playing game.toml") and nothing it said after
 * names a problem: its end is its window closing, whatever status the system gives it.
 */
export function playedThenClosed(lines: string[]): boolean {
  const at = lines.findIndex((line) => /^frost_player: playing\b/.test(line));
  return at >= 0 && !lines.slice(at + 1).some((line) => /\b(error|panicked|E\d{4})\b/i.test(line));
}

/** Closes the window of the exported player started from the editor. */
export async function closeExported(): Promise<void> {
  await call(commands.engineRunStop("exported")).catch(() => false);
}

/** A folder as a person reads it beside the game: inside the game's folder, from there. */
export function placeOf(folder: string): string {
  const project = useStudio.getState().project;
  return (project && relativeTo(projectFolder(project), folder)) ?? folder;
}

/** A run that is still going: the test, or the engine writing the folder. */
export const exporting = (run: ExportRun | undefined) => run?.phase === "testing" || run?.phase === "exporting";

/** Bytes as a person reads them: KB and MB of 1000, as the folder's size is shown by the system. */
export function size(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}
