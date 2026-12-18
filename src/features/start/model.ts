/** The start screen's data and its three ways into a game: new from a template, from a prompt, a recent one. */
import { create } from "zustand";
import type { AgentProvider } from "@/bindings";
import { executeAction, getAction } from "@/platform/actions";
import { choosePath } from "@/platform/choosePath";
import { currentEngineSettings, gamesFolder } from "@/platform/engineSettings";
import { gamePicture, keepGamePictureFrom } from "@/platform/gamePictures";
import { tx } from "@/platform/i18n";
import { RECENT_LIMIT } from "./constants";
import { useFound } from "./scan";
import {
  call,
  commands,
  isCancelled,
  isTauri,
  type EngineNewGame,
  type EngineStatus,
  type EngineRunStrip,
  type EngineShelfGame,
  type EngineStripPicture,
  type EngineTemplateLook,
  type EngineTemplate,
  type RecentProject,
} from "@/platform/ipc";
import { openProject, useProject } from "@/platform/project";
import { resolveRemoteLocation } from "@/platform/remote";
import { notifications } from "@/workbench/contributions";
import { openRemoteProject } from "@/workbench/projectWindow";

/**
 * What the start screen says about a template the engine has; one not listed here shows as its
 * name with the engine's own line about it. The engine makes the game (`frost new`) and draws its
 * picture; these are the editor's names for the cards, in the order they are offered.
 */
export interface TemplateInfo {
  name: string;
  /** One line on its row of the finished games. */
  line: string;
  /** What kind of game it is, first on its page. */
  kind: string;
  /** What it is, in a few sentences. */
  about: string;
  tags: string[];
}

export const TEMPLATE_INFO: Record<string, TemplateInfo> = {
  platformer: {
    name: "Cinder",
    line: "A platformer: a tilemap level, a camera, lives",
    kind: "A platformer",
    about:
      "A dusk level you walk and jump through, past crawlers, to a beacon. The level is a block of text you can read, and paint.",
    tags: ["2D", "Luau"],
  },
  ballast: {
    name: "Ballast",
    line: "A physics puzzle: a crate, a lift, a seesaw",
    kind: "A physics puzzle",
    about:
      "Push a crate onto a switch and ride the lift, drop a weight on a seesaw, let a drawbridge off its chain, and get past the darts behind a shield.",
    tags: ["2D", "Luau", "Physics"],
  },
  breaker: {
    name: "Breaker",
    line: "A brick breaker: three levels, capsules, a combo",
    kind: "A brick breaker",
    about:
      "A paddle, a ball and a wall of bricks. Capsules fall from some bricks and change the paddle or the ball; a streak of hits is a combo.",
    tags: ["2D", "Luau"],
  },
  arena: {
    name: "Vigil",
    line: "One screen: waves of enemies, a score, lives",
    kind: "An arena",
    about: "One room and five waves. You move and shoot, the waves thicken, and the score is all there is.",
    tags: ["2D", "Luau"],
  },
  shooter: {
    name: "Lamplighter",
    line: "A top-down shooter: four waves and a boss",
    kind: "A top-down shooter",
    about:
      "A yard at dusk, seen from above. Walk with the keys and aim with the pointer through four waves to a boss with phases.",
    tags: ["2D", "Luau"],
  },
  pong: {
    name: "Paddle game",
    line: "Two players, one keyboard, one script",
    kind: "A paddle game",
    about:
      "Two paddles, a ball, first to five. One scene and one script of 140 lines: the place to read how a game is put together.",
    tags: ["2D", "Luau"],
  },
  embers: {
    name: "Embers",
    line: "A 3D arena: eight embers to gather, two wardens",
    kind: "A 3D arena",
    about:
      "A third-person arena in 3D. Steer the hero round ramps and pillars with the camera behind, gather eight glowing embers, and keep clear of the two wardens.",
    tags: ["3D", "Luau"],
  },
  blank: {
    name: "Empty game",
    line: "One square that moves; every key written out",
    kind: "A blank game",
    about:
      "A square on an empty frame. The project file has every key written out with what it does, so even a start from nothing runs.",
    tags: ["2D", "Luau"],
  },
};

/** Action of the built-in Agents view that fills its composer with a prepared task. */
const AGENT_TASK_ACTION = "agents.newTaskWithContext";
/** The studio feature's action: the game in a folder plays once it is opened (reached by its id, as features are). */
const PLAY_OPENED_ACTION = "studio.game.playWhenOpened";

/** The game about to be made, while the screen asks for its name. */
export interface Naming {
  kind: "template" | "new" | "prompt";
  template: string;
  /** The description, when the game comes from the prompt box. */
  prompt?: string;
  name: string;
  /** The games folder the game goes into, as a full path. */
  folder: string;
  /** Why this name cannot be used, once known. */
  problem: string | null;
}

/** The template "New empty game" writes; it is not offered as a finished game. */
export const EMPTY_TEMPLATE = "blank";

interface StartState {
  recents: RecentProject[];
  /** The finished small games the engine has. */
  templates: string[];
  /** The engine has the empty template. */
  empty: boolean;
  /** The coding agents installed on this machine; null until asked (or with no backend to ask). */
  agents: AgentProvider[] | null;
  /** The template a described game starts from; null is the first one. */
  base: string | null;
  engine: EngineStatus | null;
  home: string | null;
  loaded: boolean;
  /** What is being made or opened: a template id, `"prompt"`, or a recent project's path. */
  busy: string | null;
  error: string | null;
  naming: Naming | null;
  /** Goes up when a game's picture was taken, so the shelf draws it. */
  pictures: number;
  /** What is kept of each shelved game besides its picture (the moment it was left, its run's length), by folder. */
  shelf: Record<string, EngineShelfGame>;
  /** Shelved games opened with only their files read: their scripts have not run here. */
  unrun: Record<string, true>;
  /** Your games whose folder is gone from disk: taken off the list, and said once, by name. */
  gone: string[];
  /** What stands in front, left of the stage: one of the person's games, or a finished game picked; null is the default. */
  front: Front | null;
  /** Pictures of each shelved game's recorded run, by its folder, once the engine drew them. */
  strips: Record<string, EngineRunStrip>;
  /** What the engine says about each template (its `template.toml`), by name. */
  abouts: Record<string, string>;
  /** Each template's picture as the engine draws it, once drawn in this run of the app. */
  templatePictures: Record<string, string>;
  /** Pictures of each template's recorded run, by its name, once the engine drew them. */
  templateStrips: Record<string, EngineStripPicture[]>;
  /** How many steps each template's recorded run is, by its name; null for one that records none. */
  templateRuns: Record<string, number | null>;
}

export const useStart = create<StartState>(() => ({
  recents: [],
  templates: [],
  empty: false,
  agents: null,
  base: null,
  engine: null,
  home: null,
  loaded: false,
  busy: null,
  error: null,
  naming: null,
  pictures: 0,
  templatePictures: {},
  templateStrips: {},
  templateRuns: {},
  abouts: {},
  strips: {},
  shelf: {},
  unrun: {},
  gone: [],
  front: null,
}));

/** The load in flight or done: a button pressed before the templates arrive waits for them. */
let loading: Promise<void> | null = null;
/** The engine has said which templates it has, in this run of the app. */
let listed = false;

/**
 * What the landing kept of the engine's answers from the last run of the app: its templates and
 * their pictures. The first paint draws them at once; the engine's answers replace them.
 */
const KEPT = "coldwave.start.kept";
interface Kept {
  templates: EngineTemplate[];
  pictures: Record<string, string>;
}

function readKept(): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) ?? "null") as Kept | null;
    return kept && Array.isArray(kept.templates) ? { templates: kept.templates, pictures: kept.pictures ?? {} } : null;
  } catch {
    return null;
  }
}

function keep(patch: Partial<Kept>) {
  try {
    const kept = { ...(readKept() ?? { templates: [], pictures: {} }), ...patch };
    localStorage.setItem(KEPT, JSON.stringify(kept));
  } catch {
    // Storage full or not there: the next run waits for the engine instead.
  }
}

/** The templates as the screen offers them, from the engine's list. */
function templatesFrom(shipped: readonly EngineTemplate[]): Pick<StartState, "templates" | "empty" | "abouts"> {
  const ids = offered(shipped.map((t) => t.name));
  const templates = ids.filter((id) => id !== EMPTY_TEMPLATE);
  return {
    templates,
    empty: templates.length !== ids.length,
    abouts: Object.fromEntries(shipped.flatMap((t) => (t.about ? [[t.name, t.about]] : []))),
  };
}

export function loadStart(): Promise<void> {
  loading = load();
  return loading;
}

/**
 * The landing's data. What the editor holds itself comes first (your games, the moments they
 * were left, the templates as last listed) so the first paint is whole; what needs the engine
 * (its version, its list, the pictures it draws) lands after it, in place.
 */
async function load(): Promise<void> {
  if (!isTauri()) {
    useStart.setState({ loaded: true });
    return;
  }
  const kept = readKept();
  if (kept && !listed && !useStart.getState().templates.length) {
    useStart.setState({ ...templatesFrom(kept.templates), templatePictures: kept.pictures });
  }
  const frostPath = currentEngineSettings().frostPath || null;
  const fromEngine = Promise.all([
    call(commands.engineTemplates(frostPath)).catch(() => null),
    call(commands.engineStatus(frostPath)).catch(() => null),
  ]);
  // A described game is handed to a coding agent: the screen says which are there. With no game
  // open the window has no agents of its own to ask: the engine door reads the same list then.
  void call(commands.agentProviders())
    .catch(() => call(commands.engineAgentsInstalled()))
    .then((all) => useStart.setState({ agents: all.filter((agent) => agent.installed) }))
    .catch(() => {});
  const [recents, home] = await Promise.all([
    commands.recentProjects().catch(() => [] as RecentProject[]),
    import("@tauri-apps/api/path").then((m) => m.homeDir()).catch(() => null),
  ]);
  useStart.setState({
    recents: recents.filter((r) => !goneFolders.has(r.path)),
    home: home ? home.replace(/[\\/]+$/, "") : null,
    loaded: true,
  });
  void leaveGone(recents);
  void readShelf();
  const [shipped, engine] = await fromEngine;
  if (shipped) {
    listed = true;
    keep({ templates: shipped });
    useStart.setState(templatesFrom(shipped));
  }
  useStart.setState({ engine });
  void takeFirstPictures().then(drawTemplates).then(drawRuns);
}

/** The moment each shelved game was left and its run's length, kept beside its picture. */
async function readShelf(): Promise<void> {
  const games = shelved(useStart.getState().recents);
  if (!games.length) return;
  const read = await call(commands.engineShelf(games.map((g) => g.path))).catch(() => null);
  if (read) useStart.setState({ shelf: Object.fromEntries(games.map((g, i) => [g.path, read[i]!])) });
  // A folder answered "only read its files" has not run here: no picture, and it says so.
  const statuses = await Promise.all(games.map((g) => call(commands.projectTrustStatus(g.path)).catch(() => null)));
  const unrun = Object.fromEntries(
    games.flatMap((g, i) => (statuses[i]?.decided && !statuses[i]!.trusted ? [[g.path, true as const]] : [])),
  );
  useStart.setState({ unrun });
}

/**
 * The picture a finished game stands as: its recorded run two seconds in, past a title screen,
 * once the engine drew the run; else the first picture it drew (or kept from the last run).
 */
export function templateStill(
  state: Pick<StartState, "templatePictures" | "templateStrips">,
  id: string,
): string | null {
  const strip = state.templateStrips[id] ?? [];
  const played = strip.find((picture) => picture.step >= 2 * 60) ?? strip[strip.length - 1];
  return played?.url || state.templatePictures[id] || null;
}

/** One of the person's games, by folder, or a finished game to start from, by the engine's name. */
export type Front = { game: string } | { template: string };

/** The person's games on the shelf, the last opened first. */
export function shelved(recents: readonly RecentProject[]): RecentProject[] {
  return [...recents].sort((a, b) => (b.openedAtMs ?? 0) - (a.openedAtMs ?? 0)).slice(0, RECENT_LIMIT);
}

/**
 * What stands in front: the one picked, else the game last worked on, else (no games yet) the
 * first finished game that records a run, else the first one.
 */
export function frontOf(
  state: Pick<StartState, "front" | "recents" | "templates" | "templateStrips"> & { empty?: boolean },
): Front | null {
  const games = shelved(state.recents);
  const picked = state.front;
  if (picked && "game" in picked && games.some((g) => g.path === picked.game)) return picked;
  // The empty game is offered beside the engine's templates (`empty`), not among them.
  const offered = (id: string) => state.templates.includes(id) || (id === EMPTY_TEMPLATE && !!state.empty);
  if (picked && "template" in picked && offered(picked.template)) return picked;
  if (games[0]) return { game: games[0].path };
  const ran = state.templates.find((id) => state.templateStrips[id]?.length);
  const id = ran ?? state.templates[0];
  return id ? { template: id } : null;
}

export function setFront(front: Front) {
  if (useStart.getState().busy) return;
  useStart.setState({ front, error: null });
}

/** The runs drawn in this run of the app, by folder: asked once each. */
const runs = new Map<string, EngineRunStrip>();
let drawingRuns = false;

/**
 * Has the engine draw what Continue would replay of each shelved game (the session kept with
 * the moment it was left), one game at a time and after every first picture: the pictures a
 * card is scrubbed through. A game whose files changed since cannot come back the same, and
 * says so instead. Each moment is drawn once.
 */
async function drawRuns(): Promise<void> {
  if (!isTauri() || drawingRuns) return;
  drawingRuns = true;
  try {
    for (const game of useStart.getState().recents.slice(0, RECENT_LIMIT)) {
      // With no engine the host still answers with what it kept: a run drawn before, or that
      // the files changed since. Only a run never drawn needs the engine, and then nothing is said.
      if (!useStart.getState().engine || folderOpen()) return;
      if (!runs.has(game.path)) {
        // oxlint-disable-next-line no-await-in-loop -- one game's run strip at a time, so drawing the list never runs several engines at once
        const strip = await call(commands.engineRunStrip(currentEngineSettings().frostPath || null, game.path)).catch(
          () => null,
        );
        if (strip) runs.set(game.path, strip);
      }
      const strip = runs.get(game.path);
      if (strip) useStart.setState((state) => ({ strips: { ...state.strips, [game.path]: strip } }));
    }
  } finally {
    drawingRuns = false;
  }
}

/**
 * The engine's templates in the order the screen offers them: the ones the editor has words
 * for in its own order (the first takes the large place), then any other, as the engine lists it.
 */
export function offered(names: readonly string[]): string[] {
  const known = Object.keys(TEMPLATE_INFO);
  const rank = (name: string) => (known.includes(name) ? known.indexOf(name) : known.length);
  return names
    .map((name, i) => ({ name, i }))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.i - b.i)
    .map((t) => t.name);
}

/**
 * A folder is open in the window: the start screen is not shown, and the pictures it draws
 * (each an engine of its own, run for half a second) wait for it to come back, when it loads
 * again and they go on where they stopped; the engine's time is the open game's.
 */
const folderOpen = () => Boolean(useProject.getState().project);

/** The pictures drawn in this run, kept when the screen loads again. */
const drawn: Record<string, EngineTemplateLook> = {};
let drawing = false;

/**
 * Has the engine draw each template the screen offers, one at a time: it makes the game in a
 * folder of the editor's own and runs it for half a second with no window.
 */
async function drawTemplates(): Promise<void> {
  if (!isTauri() || drawing) return;
  drawing = true;
  try {
    const { templates, empty } = useStart.getState();
    // The empty game is a finished game to start from too: it has its row and its picture.
    for (const id of empty ? [...templates, EMPTY_TEMPLATE] : templates) {
      const { engine } = useStart.getState();
      if (!engine?.frost || engine.frostProblem || folderOpen()) return;
      if (!(id in drawn)) {
        // oxlint-disable-next-line no-await-in-loop -- one template's look at a time, so drawing never runs several engines at once
        drawn[id] = await call(commands.engineTemplateLook(currentEngineSettings().frostPath || null, id)).catch(
          () => ({
            picture: "",
            strip: [],
            runSteps: null,
          }),
        );
      }
      const look = drawn[id]!;
      // The next first paint shows the picture it stands as.
      const still = templateStill(
        { templatePictures: { [id]: look.picture }, templateStrips: { [id]: look.strip } },
        id,
      );
      if (still) keep({ pictures: { ...readKept()?.pictures, [id]: still } });
      useStart.setState((state) => ({
        templatePictures: { ...state.templatePictures, [id]: look.picture },
        templateStrips: { ...state.templateStrips, [id]: look.strip },
        templateRuns: { ...state.templateRuns, [id]: look.runSteps },
      }));
    }
  } finally {
    drawing = false;
  }
}

const asked = new Set<string>();
let taking = false;

/**
 * Takes a first picture of each shelved game that has none, opened here or found on this
 * computer: the engine runs it for half a second with no window. One at a time, once a game
 * for each run of the app.
 */
export async function takeFirstPictures(): Promise<void> {
  if (!isTauri() || taking) return;
  taking = true;
  try {
    for (;;) {
      const { recents, engine } = useStart.getState();
      if (!engine?.frost || engine.frostProblem || folderOpen()) return;
      // The games on the shelf: those opened here, then those found on this computer. The host
      // draws only a folder the person let run; any other keeps its icon or its letter.
      const opened = recents.slice(0, RECENT_LIMIT).map((game) => game.path);
      const found = useFound
        .getState()
        .games.map((game) => game.path)
        .filter((path) => !opened.includes(path))
        .slice(0, RECENT_LIMIT);
      const path = [...opened, ...found].find((path) => !asked.has(path) && !gamePicture(path));
      if (!path) return;
      const next = { path };
      asked.add(next.path);
      // oxlint-disable-next-line no-await-in-loop -- one game's picture at a time, so drawing never runs several engines at once
      const url = await call(commands.engineFirstPicture(currentEngineSettings().frostPath || null, next.path)).catch(
        () => null,
      );
      if (!url) continue;
      // oxlint-disable-next-line no-await-in-loop -- one game's picture at a time, so drawing never runs several engines at once
      await keepGamePictureFrom(next.path, url);
      useStart.setState((state) => ({ pictures: state.pictures + 1 }));
    }
  } finally {
    taking = false;
  }
}

// Another game opened in the window: a name asked for the game that was to be made (the start
// screen's front finished game) is no longer asked, never a dialog over the game just opened.
useProject.subscribe((now, was) => {
  const opened = now.project?.root;
  if (opened && opened !== was.project?.root && useStart.getState().naming) useStart.setState({ naming: null });
});

// A walk that found games has their first pictures taken: those found are on the shelf too.
useFound.subscribe((now, was) => {
  if (now.games !== was.games) void takeFirstPictures();
});

/** Asks again where the engine tool is: the settings load after the screen, and the user may change the path. */
export async function refreshEngine(frostPath: string): Promise<void> {
  if (!isTauri()) return;
  const engine = await call(commands.engineStatus(frostPath || null)).catch(() => null);
  if (currentEngineSettings().frostPath !== frostPath) return;
  useStart.setState({ engine });
  void takeFirstPictures().then(drawTemplates).then(drawRuns);
}

function message(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

/** Runs one start-screen job at a time; a failure's text stays on the screen until the next job. */
async function job<T>(busy: string, run: () => Promise<T>): Promise<T | null> {
  if (useStart.getState().busy) return null;
  useStart.setState({ busy, error: null });
  try {
    return await run();
  } catch (e) {
    if (!isCancelled(e)) useStart.setState({ error: message(e) });
    return null;
  } finally {
    useStart.setState({ busy: null });
  }
}

/**
 * Has the engine make a game from `template` in `into`, or in a folder the native chooser asks
 * for when none is given. Null when the chooser was cancelled. The folder holds only what the
 * engine just wrote, so it is trusted, as a project the person just created is.
 */
async function createProject(template: string, into?: string): Promise<EngineNewGame | null> {
  const defaultPath = useProject.getState().settings?.general?.defaultProjectDirectory?.trim() || undefined;
  const dir =
    into ?? (await choosePath({ directory: true, title: tx("Choose an empty folder for the game"), defaultPath }));
  if (!dir) return null;
  const frostPath = currentEngineSettings().frostPath || null;
  const game = await call(commands.engineCreateProject(frostPath, template, dir));
  await call(commands.projectTrustSet(game.folder, true, false)).catch(() => {
    // Not trusted: opening asks, as for any folder.
  });
  // Checked, and tested when it records a run, before it opens: the editor opens on what they
  // found (a game that does not check opens on its problem all the same).
  await call(commands.engineCheckMade(frostPath, game.folder)).catch(() => null);
  return game;
}

/** The templates, once the engine has listed them. */
async function ready(): Promise<void> {
  if (!listed) await (loading ?? loadStart());
}

/** What "New empty game" starts from: the empty template, or the first game of a backend without it. */
function defaultTemplate(): string {
  const { empty, templates } = useStart.getState();
  const template = empty ? EMPTY_TEMPLATE : templates[0];
  if (!template) throw new Error(tx("No game template is available."));
  return template;
}

/** The template a described game starts from: the one picked, while the backend still ships it. */
export function baseTemplate(state: Pick<StartState, "templates" | "base">): string | undefined {
  return state.base && state.templates.includes(state.base) ? state.base : state.templates[0];
}

export function setBaseTemplate(template: string) {
  useStart.setState({ base: template });
}

/**
 * New game from `template` (the first one when not given), then opened: in `into`, or in a
 * folder the native chooser asks for.
 */
export function newGame(template?: string, into?: string, thenPlay = false): Promise<boolean> {
  return job(template ?? "new", async () => {
    if (!template) await ready();
    const game = await createProject(template ?? defaultTemplate(), into);
    if (!game) return false;
    const folder = game.folder;
    // "Make it and play": the game that was made plays once the editor has it running.
    if (thenPlay && getAction(PLAY_OPENED_ACTION)) await executeAction(PLAY_OPENED_ACTION, folder).catch(() => {});
    await openMadeHere(folder);
    return true;
  }).then((done) => done === true);
}

/**
 * A game just made opens in this window, the editor's own choice: never upstream's question of
 * where to open it. With a game open, its work is saved first, then the leave guard runs
 * (processes still running are asked about there) and the new game takes the window.
 */
async function openMadeHere(folder: string): Promise<void> {
  if (!useProject.getState().project || !getAction("file.openProjectPath")) {
    await openProject(folder);
    return;
  }
  if (getAction("file.save")) await executeAction("file.save").catch(() => {});
  await executeAction("file.openProjectPath", { path: folder, newWindow: false });
}

/** The task the Agents view is given: the game's files by name, then the person's words. */
export function agentTask(prompt: string, game: Pick<EngineNewGame, "scene" | "script">): string {
  const { scene, script } = game;
  if (!scene || !script)
    return `${tx("Turn the template in this folder into the game described below. Keep the game runnable after every change.")}\n\n${prompt}`;
  return `${tx`Turn the template in this folder into the game described below. ${"game.toml"} is the project file, ${scene} is the scene and ${script} is the script. Keep the game runnable after every change.`}\n\n${prompt}`;
}

/**
 * The prompt box: a new game from the picked template (in `into`, or in a folder the native
 * chooser asks for), opened, and the Agents view's composer filled with the task. The user
 * sends it; nothing runs unasked.
 */
export function makeFromPrompt(text: string, into?: string): Promise<boolean> {
  const prompt = text.trim();
  if (!prompt) return Promise.resolve(false);
  return job("prompt", async () => {
    await ready();
    const template = baseTemplate(useStart.getState()) ?? defaultTemplate();
    const game = await createProject(template, into);
    if (!game) return false;
    await openMadeHere(game.folder);
    const task = agentTask(prompt, game);
    const handed = await executeAction(AGENT_TASK_ACTION, { text: task, freshDraft: true }).catch(() => false);
    if (!handed)
      notifications().notify({
        level: "warning",
        title: tx("The game is ready, but the Agents view could not be opened"),
        body: task,
      });
    return true;
  }).then((done) => done === true);
}

/** Why `name` cannot be a game's folder name; null when it can. */
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return tx("Give the game a name.");
  if (/[\\/]/.test(trimmed) || trimmed === "." || trimmed === "..")
    return tx("A name is one folder: it cannot contain / or \\.");
  return null;
}

/** A folder name from the first words of a description: `a-paper-boat`. */
function slug(text: string): string {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.slice(0, 3).join("-") || "my-game";
}

/** The names in `folder`; none when it does not exist yet. */
async function namesIn(folder: string): Promise<string[]> {
  const entries = await call(commands.fsReadDir(folder)).catch(() => []);
  return entries.map((e) => e.name);
}

/** `base`, or `base-2`, `base-3`… when the folder already holds that name. */
export function freeName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Asks for the new game's name on the start screen: a template card, New empty game or a
 * description. The game goes into the games folder under that name; nothing is written until
 * `createNamed`.
 */
export async function askName(
  what: { kind: "template"; template: string } | { kind: "new" } | { kind: "prompt"; prompt: string },
  /**
   * Asked for the finished game that stands in front on the landing. The answer waits for the
   * engine, and by then the landing may have gone (a project opened, or was put back as the app
   * loaded again) or another game may stand in front: then nothing is asked.
   */
  ofFront = false,
  /** The folder the game is made in, in place of the games folder (a folder opened that holds no game). */
  into?: string,
): Promise<void> {
  if (useStart.getState().busy) return;
  if (what.kind === "prompt" && !what.prompt.trim()) return;
  const gone = () => {
    if (!ofFront || what.kind !== "template") return false;
    const front = frontOf(useStart.getState());
    return (
      useProject.getState().project !== null || !(front && "template" in front && front.template === what.template)
    );
  };
  await ready();
  if (gone()) return;
  const state = useStart.getState();
  const template =
    what.kind === "template"
      ? what.template
      : what.kind === "prompt"
        ? baseTemplate(state)
        : state.empty
          ? EMPTY_TEMPLATE
          : state.templates[0];
  if (!template) {
    useStart.setState({ error: tx("No game template is available.") });
    return;
  }
  const folder = into ?? gamesFolder(currentEngineSettings(), state.home);
  const kind = what.kind;
  const prompt = what.kind === "prompt" ? what.prompt.trim() : undefined;
  // Without a home folder to put `~` in, there is no games folder to offer: the chooser asks.
  if (folder.startsWith("~")) {
    await make({ kind, template, prompt, name: "", folder, problem: null });
    return;
  }
  const base =
    what.kind === "template"
      ? slug(TEMPLATE_INFO[template]?.name ?? template)
      : what.kind === "prompt"
        ? slug(what.prompt)
        : "my-game";
  const name = freeName(base, await namesIn(folder));
  if (gone()) return;
  useStart.setState({
    error: null,
    naming: { kind, template, prompt, name, folder, problem: null },
  });
}

export function setGameName(name: string) {
  const naming = useStart.getState().naming;
  if (naming) useStart.setState({ naming: { ...naming, name, problem: name.trim() ? nameProblem(name) : null } });
}

/** The question is dropped: by Cancel, and when the landing it was asked on goes. A game being made keeps it. */
export function cancelNaming() {
  if (!useStart.getState().busy) useStart.setState({ naming: null, error: null });
}

/** Where the game being named will be written. */
export function namingPath(naming: Pick<Naming, "folder" | "name">): string {
  return `${naming.folder.replace(/[\\/]+$/, "")}/${naming.name.trim()}`;
}

function make(naming: Naming, into?: string): Promise<boolean> {
  return naming.kind === "prompt"
    ? makeFromPrompt(naming.prompt ?? "", into)
    : newGame(naming.kind === "template" ? naming.template : undefined, into, true);
}

/** Makes the game being named in the games folder. A folder with something in it is refused here, by name. */
export async function createNamed(): Promise<boolean> {
  const naming = useStart.getState().naming;
  if (!naming || useStart.getState().busy) return false;
  const problem = nameProblem(naming.name);
  const target = namingPath(naming);
  const taken = problem ? [] : await namesIn(target);
  if (problem || taken.length > 0) {
    const name = naming.name.trim();
    useStart.setState({
      naming: { ...naming, problem: problem ?? tx`There is already a folder named ${name} with files in it.` },
    });
    return false;
  }
  const done = await make(naming, target);
  if (done) useStart.setState({ naming: null });
  return done;
}

/** Makes the game being named in a folder the native chooser asks for, instead of the games folder. */
export async function createInChosenFolder(): Promise<boolean> {
  const naming = useStart.getState().naming;
  if (!naming || useStart.getState().busy) return false;
  const done = await make(naming);
  if (done) useStart.setState({ naming: null });
  return done;
}

export function openRecentProject(project: Pick<RecentProject, "path" | "name">): Promise<boolean> {
  return job(project.path, async () => {
    const remote = await resolveRemoteLocation(project.path);
    if (remote) return openRemoteProject(remote.target, remote.path);
    // Gone from disk since the list was read: it leaves the list, said beside the count, and nothing fails.
    if (
      !(await call(commands.fsReadDir(project.path)).then(
        () => true,
        () => false,
      ))
    ) {
      await leaveGone([project as RecentProject]);
      return false;
    }
    await openProject(project.path);
    return true;
  }).then((done) => done === true);
}

/**
 * Your games whose folder is no longer on disk (moved, or deleted) leave the list, the editor's
 * recent projects with them, and are said by name in the shelf's head: never a card that fails.
 */
const left = new Set<string>();
/** The folders found gone in this run of the app: kept off the list however it is read again. */
const goneFolders = new Set<string>();
async function leaveGone(recents: readonly RecentProject[]): Promise<void> {
  // Asked once a folder: the landing loads again as it comes back.
  const local = recents.filter((r) => !/^[a-z][\w+.-]*:\/\//i.test(r.path) && !left.has(r.path));
  for (const r of local) left.add(r.path);
  const missing = await Promise.all(
    local.map((r) =>
      call(commands.fsReadDir(r.path)).then(
        () => null,
        () => r,
      ),
    ),
  );
  const gone = missing.filter((r): r is RecentProject => r !== null);
  // A folder found there is asked again next time; a gone one is left for good.
  for (const r of local) if (!gone.includes(r)) left.delete(r.path);
  if (!gone.length) return;
  for (const r of gone) goneFolders.add(r.path);
  await Promise.all(gone.map((r) => call(commands.removeRecentProject(r.path)).catch(() => {})));
  useStart.setState((s) => ({
    recents: s.recents.filter((r) => !gone.some((g) => g.path === r.path)),
    gone: [...new Set([...s.gone, ...gone.map((g) => g.name)])],
  }));
}

/** Replaces the home directory prefix with `~`. */
export function tildify(path: string, home: string | null): string {
  if (!home || !path.startsWith(home)) return path;
  const rest = path.slice(home.length);
  return rest === "" || /^[\\/]/.test(rest) ? `~${rest}` : path;
}

/** When a project was last opened, in words: today, yesterday, a count of days, then the date. */
export function openedLabel(ms: number | null, now = Date.now()): string | null {
  if (!ms) return null;
  const days = Math.floor((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 0) return tx("today");
  if (days === 1) return tx("yesterday");
  if (days < 30) return tx`${days} days ago`;
  return new Date(ms).toLocaleDateString();
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function _resetStartForTests() {
  loading = null;
  listed = false;
  for (const id of Object.keys(drawn)) delete drawn[id];
  runs.clear();
  useStart.setState({
    templatePictures: {},
    templateStrips: {},
    templateRuns: {},
    abouts: {},
    strips: {},
    shelf: {},
    unrun: {},
    gone: [],
    front: null,
    recents: [],
    templates: [],
    empty: false,
    base: null,
    engine: null,
    home: null,
    loaded: false,
    busy: null,
    error: null,
    naming: null,
  });
}
