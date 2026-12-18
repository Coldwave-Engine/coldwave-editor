/**
 * The layouts of a Coldwave project. Each has one column at the right with two panes: what
 * the work is about on top, and the conversation with its composer under it. Studio: the
 * game is the window, and the column's top pane is the Inspector. Code: the files are the
 * window, and the top pane is the live game. Focus: the conversation alone, in a column in
 * the middle of the window, for when there is only a conversation to have; it is the same
 * window and the same composer as in the column. Studio and Code each keep their own tool
 * window layout, and the choice is remembered per project.
 */
import { create } from "zustand";
import type { AgentEntry, AgentTask } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { setContext } from "@/platform/context";
import { tx, useI18n } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { provideFirstLayout, setChromeFilter, useChromeFilter, type ChromeFilter } from "@/workbench/chromeFilter";
import { editorService, toolWindowService, useContributions } from "@/workbench/contributions";
import { PROJECT_WIDGET, isActionEntry } from "@/workbench/mainToolbar";
import { lazyComponent } from "@/ui";
import { PROFILER_WINDOW } from "./stepCost";
import { showProblems, showProfiler } from "./dock";
// The kit's look of the text among the game's files, under the layout's mark: here, with the mark,
// so the editor's first lines are drawn in it (in the lazy dock it came a second late, and a
// stylesheet module imported for its rules alone was left out of the production build).
import "./CodeText.css";

/** Code's dock under the editor, loaded with it (it draws the game's dock line, Thread.tsx). */
const CodeDock = lazyComponent(() => import("./CodeDock").then((m) => m.CodeDock));
import { isDistractionFree, setDistractionFree } from "@/workbench/distractionFree";
import { useAgents } from "@/features/agents/store";
import { everyTool } from "@/features/engine/features";
import { openConversationAsks } from "./asks";
import { keepKeysWithGame } from "./focus";
import { seekTo } from "./scrub";
import { useStudio } from "./store";
import { clock } from "./time";
import { decisionFor, useTrial, type TrialDecision } from "./trial";
import {
  applyToolWindowLayout,
  defaultLayoutSnapshot,
  hideAllToolWindows,
  hideToolWindow,
  moveToolWindow,
  sanitizeLayoutSnapshot,
  toggleMaximizeToolWindow,
  toolWindowLayoutSnapshot,
  type ToolWindowLayoutSnapshot,
  type ToolWindowSlot,
  toolWindowsRestorable,
  useToolWindowLayout,
} from "@/workbench/toolwindows/store";
import {
  AGENTS_WINDOW,
  DISPLAY_KEY,
  DISPLAY_KIND,
  FILES_WINDOW,
  GAME_WINDOW,
  INSPECTOR_WINDOW,
  LAYOUT_CONTEXT,
  SCENE_WINDOW,
} from "./model";

export type StudioLayout = "studio" | "code" | "focus";
/** The layouts that show the game; Focus is left for one of them. */
type GameLayout = Exclude<StudioLayout, "focus">;

/** The Game layout's whole window: the game and its thread. */
const Surface = lazyComponent<object>(() => import("./DisplayEditor").then((m) => m.DisplayEditor));
/**
 * The conversation's head: the agents on the game by name at the left; at the right the open
 * one's state, and everyone on the game.
 */
const Head = lazyComponent<object>(() => import("./ConversationHead").then((m) => m.ConversationHead));
const End = lazyComponent<object>(() => import("./ConversationHead").then((m) => m.ConversationEnd));
const conversationHead = (id: string) => (id === AGENTS_WINDOW ? Head : undefined);
const conversationControl = (id: string) => (id === AGENTS_WINDOW ? End : undefined);
/** Among the files, the live game's head: "Game" and the scene; what a picture took; the window. */
const GameHead = lazyComponent<object>(() => import("./GameHead").then((m) => m.GameHead));
const GameEnd = lazyComponent<object>(() => import("./GameHead").then((m) => m.GameEnd));
/** What came of an agent's finished turn, under its last row. */
const TurnEnd = lazyComponent<{ task: AgentTask; entries: readonly AgentEntry[] }>(() =>
  import("./TurnCard").then((m) => m.TurnCard),
);
const columnHead = (id: string) => (id === GAME_WINDOW ? GameHead : conversationHead(id));
const columnControl = (id: string) => (id === GAME_WINDOW ? GameEnd : conversationControl(id));

// A new name when the Game layout's own arrangement changes, so every project takes it once.
const STORAGE_KEY = "coldwave.studio.layouts.9";
/** On the window while the conversation has it: the column's width is set by this (Surface.module.css). */
const FOCUS_MARK = "studioFocus";
/** On the window: the layout of the game showing, for the kit's look of what upstream draws in it. */
const LAYOUT_MARK = "studioLayout";
/** The left column (the things over the assets) as it is first shown. */
const LEFT_WIDTH = 248;
/** The right column as it is first shown; its edge can be dragged, and the width is kept per game. */
const COLUMN_WIDTH = 340;
/** The top pane's share of the column: 446 over 378 in a column 824 high. The divider can be dragged. */
const COLUMN_SPLIT = 446 / 824;
/** Among the files, the left column of the files as the frame draws it. */
const FILES_WIDTH = 248;
/**
 * From this window width the column's two panes stand side by side, as the frame's wide layout
 * draws them: the Inspector (or in Code the game) at the column's width, then the conversation.
 */
const COLUMNS_FROM = 1860;
/** The conversation's width beside the Inspector, in the wide layout. */
const CONVERSATION_WIDTH = 420;
/** Upstream's setting that keeps a conversation in its side window, not in a tab of the files. */
const CHAT_IN_SIDE_WINDOW = "agents.useToolWindow";
const NEW_CONVERSATION = "agents.newTask";

/** The Game layout's title bar is the game's header: its name, its views, how it runs. */
const isOurs = (id: string) => id.startsWith("studio.");
/** Tool windows that keep a stripe button in the Studio layout. */
const STUDIO_STRIPE = new Set([
  SCENE_WINDOW,
  INSPECTOR_WINDOW,
  AGENTS_WINDOW,
  "agent-sessions",
  "project",
  "commit",
  "terminal",
  "problems",
  "notifications",
]);

/** The Code layout's strips: files, search, source control, problems, terminal, the conversation, the game. */
const CODE_STRIPE = new Set([
  FILES_WINDOW,
  "find",
  "commit",
  "git",
  "problems",
  "terminal",
  AGENTS_WINDOW,
  GAME_WINDOW,
  SCENE_WINDOW,
  INSPECTOR_WINDOW,
]);
/** The conversation's strip button is a speech balloon, as plain as the others. */
const CONVERSATION_ICON = "review-comment";
/**
 * The Code layout's status bar: the engine and the game's problems, the caret and work in
 * progress, and at the right which engine is in use.
 */
const CODE_STATUS = new Set([
  "studio.engine",
  "studio.problems",
  "studio.engineInUse",
  "editor.caret",
  "workbench.tasks",
  "workbench.info",
]);

/**
 * A folder that is not a game is a plain editor: files, search, source control, the terminal
 * and the conversation. What else the workbench registers (run configurations, databases,
 * devices, accounts, what a plugin adds) is not drawn; it stays in the action search.
 */
const PLAIN_STRIPE = new Set([
  "project",
  "structure",
  "bookmarks",
  "find",
  "usages",
  "hierarchy",
  "documentation",
  "problems",
  "todo",
  "commit",
  "git",
  "terminal",
  AGENTS_WINDOW,
  "agent-sessions",
  "notifications",
]);
/**
 * The plain editor's toolbar: the project, the branch, and the actions put there (the search,
 * and what the person adds); no run configuration and no build.
 */
const plainTitle = (id: string) => id === PROJECT_WIDGET || id.startsWith("vcs.") || isActionEntry(id);
/** The plain editor's status bar: the editor's own items and work in progress. */
const PLAIN_STATUS = ["workbench.", "editor.", "editor-lsp.", "app.", "code-insight.", "macros.", "agents.", "vim."];
const plainStatus = (id: string) => PLAIN_STATUS.some((prefix) => id.startsWith(prefix));
const PLAIN: ChromeFilter = {
  titleItem: plainTitle,
  stripeButton: (id) => PLAIN_STRIPE.has(id),
  statusItem: plainStatus,
  moreWindows: false,
};

/** `layout` is null while the open folder is not a Coldwave project. */
export const useStudioLayout = create<{ layout: StudioLayout | null }>(() => ({ layout: null }));

interface Saved {
  layout: StudioLayout;
  /** The tool window layout of each layout that is not showing. Focus has none: it is always the same. */
  kept: Partial<Record<GameLayout, ToolWindowLayoutSnapshot>>;
  /** In Focus: the layout it was entered from, and is left for. */
  from?: GameLayout;
}

function readAll(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function read(root: string): Saved | null {
  const raw = readAll()[root];
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { layout?: unknown; kept?: unknown; from?: unknown };
  if (r.layout !== "studio" && r.layout !== "code" && r.layout !== "focus") return null;
  const kept = r.kept && typeof r.kept === "object" ? (r.kept as Record<string, unknown>) : {};
  return {
    layout: r.layout,
    kept: {
      ...(kept.studio ? { studio: sanitizeLayoutSnapshot(kept.studio) } : {}),
      ...(kept.code ? { code: sanitizeLayoutSnapshot(kept.code) } : {}),
    },
    ...(r.from === "studio" || r.from === "code" ? { from: r.from } : {}),
  };
}

function write(root: string, saved: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(), [root]: saved }));
  } catch {
    /* storage unavailable: the choice lasts for this session */
  }
}

/**
 * The Studio tool windows over the project's current layout (sizes of the bottom kept): the
 * game, the things over the assets at its left, and one column at its right with the
 * Inspector over the conversation.
 */
export function studioSnapshot(base: ToolWindowLayoutSnapshot): ToolWindowLayoutSnapshot {
  return {
    ...base,
    // The classic panels dock when asked for and stay where they were put.
    visible: {
      left: SCENE_WINDOW,
      "left-split": null,
      bottom: null,
      "bottom-split": null,
      right: INSPECTOR_WINDOW,
      "right-split": AGENTS_WINDOW,
    },
    sizes: { ...base.sizes, left: LEFT_WIDTH, right: COLUMN_WIDTH },
    splits: { ...base.splits, right: COLUMN_SPLIT },
    placements: {
      ...base.placements,
      [SCENE_WINDOW]: { anchor: "left", split: false },
      [INSPECTOR_WINDOW]: { anchor: "right", split: false },
      [AGENTS_WINDOW]: { anchor: "right", split: true },
      // The list of all conversations stands in the conversation's own place.
      [SESSIONS_WINDOW]: { anchor: "right", split: true },
    },
  };
}

/** The conversation alone: its window is the only one, and it is given the whole frame. */
export function focusSnapshot(base: ToolWindowLayoutSnapshot): ToolWindowLayoutSnapshot {
  return {
    ...base,
    visible: {
      left: null,
      "left-split": null,
      bottom: null,
      "bottom-split": null,
      right: AGENTS_WINDOW,
      "right-split": null,
    },
    placements: {
      ...base.placements,
      [AGENTS_WINDOW]: { anchor: "right", split: false },
      [SESSIONS_WINDOW]: { anchor: "right", split: false },
    },
  };
}

/** The Code layout over the project's current one: the same, with the column at the right. */
export function codeSnapshot(base: ToolWindowLayoutSnapshot): ToolWindowLayoutSnapshot {
  return {
    ...base,
    // The same column as beside the game, with the live game in its top pane: a change can
    // be asked for and watched without leaving the file.
    // The files are the left column, as wide as the frame's (248): the game's by kind, or its search.
    visible: {
      ...base.visible,
      left: base.visible.left === "find" ? "find" : FILES_WINDOW,
      right: GAME_WINDOW,
      "right-split": AGENTS_WINDOW,
    },
    sizes: { ...base.sizes, left: FILES_WIDTH, right: COLUMN_WIDTH },
    // The same split as beside the game: the live game, its transport and its parts on top.
    splits: { ...base.splits, right: COLUMN_SPLIT },
    placements: {
      ...base.placements,
      [FILES_WINDOW]: { anchor: "left", split: false },
      [GAME_WINDOW]: { anchor: "right", split: false },
      [AGENTS_WINDOW]: { anchor: "right", split: true },
      [SESSIONS_WINDOW]: { anchor: "right", split: true },
    },
    // Search has a button here though nothing was searched for yet.
    stripeButtons: { ...base.stripeButtons, find: true },
  };
}

/** After a folded request: the moment of the game its change was decided at, and how. */
function requestNote(sentMs: number | null, untilMs: number | null) {
  const decision = decisionFor(sentMs, untilMs);
  if (!decision) return undefined;
  const at = clock(decision.step);
  const kept = decision.kind === "kept";
  // "{file} put back" is one catalog entry, whatever is put in it.
  const file = at;
  return {
    text: kept ? tx`${at} kept` : tx`${file} put back`,
    kept,
    files: decision.files,
    open: () => void seekTo(decision.step),
  };
}

/** How often, and for how long, the side window is looked at for a place to write. */
const COMPOSER_CHECK_MS = 500;
const COMPOSER_CHECKS = 16;
let checking: ReturnType<typeof setInterval> | null = null;

/**
 * Beside the game there is always somewhere to write, and so somewhere for a change on
 * trial to wait: a conversation, or the page a new one starts from. Upstream's window
 * opens on its list of tasks when it remembers neither, and it may not be there yet when
 * a game has just opened, so this looks more than once.
 */
export function composerAtHand() {
  if (checking) clearInterval(checking);
  let left = COMPOSER_CHECKS;
  const look = () => {
    left -= 1;
    const done = useStudioLayout.getState().layout === null || left <= 0;
    if (done && checking) {
      clearInterval(checking);
      checking = null;
    }
    if (useStudioLayout.getState().layout === null) return;
    // It keeps looking after it found one: upstream's window, restoring what it remembers
    // of a project just opened, goes back to its list a moment after.
    const side = document.querySelector(`[data-toolwindow="${AGENTS_WINDOW}"]`);
    // Only when the conversation is what is beside the game: asking for a new one would
    // bring its window up over another the person has opened there since (the Inspector).
    if (!side || side.querySelector('[role="textbox"]') || !toolWindowService().isVisible(AGENTS_WINDOW)) return;
    if (useStudioLayout.getState().layout === "studio") keepKeysWithGame();
    void executeAction(NEW_CONVERSATION).catch(() => {});
  };
  checking = setInterval(look, COMPOSER_CHECK_MS);
  const mine = checking;
  // The person's own hand in that window ends the looking at once: what they open there
  // (the list of conversations) is what they want to see.
  const touched = (e: Event) => {
    const on = e.target instanceof Element ? e.target : null;
    if (!on?.closest(`[data-toolwindow="${AGENTS_WINDOW}"]`)) return;
    document.removeEventListener("pointerdown", touched, true);
    document.removeEventListener("keydown", touched, true);
    if (checking === mine) {
      clearInterval(mine);
      checking = null;
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("pointerdown", touched, true);
    document.addEventListener("keydown", touched, true);
  }
}

let root: string | null = null;
let stopFollowing: (() => void) | null = null;
let removeFilter: (() => void) | null = null;
let stopFocus: (() => void) | null = null;

/** What is ours in both layouts: the header is the game's, and nothing is tinted per project. */
// A game's panels leave view only by the layout's own controls ("Only the conversation"), never
// by hiding them all at once (code frame 1).
// The column's windows stay in view: no Hide, no hiding them by a key, a click or a drag.
const KEPT = new Set([GAME_WINDOW, INSPECTOR_WINDOW, AGENTS_WINDOW]);
/** Upstream's list of all conversations (the conversation's menu, "All conversations…"). */
const SESSIONS_WINDOW = "agent-sessions";

/**
 * The tool windows a game's layout has a place for, as the frames draw them (placed()).
 * Any other opens nowhere; one that stands for a thing the game keeps in a place of its own
 * shows it there instead (Problems is the dock's tab).
 */
function placed(layout: StudioLayout, id: string): boolean {
  // The conversation, and the list of all of them its menu opens, in both.
  if (id === AGENTS_WINDOW || id === SESSIONS_WINDOW) return true;
  // Among the files: the game at the right, the game's files by kind (FILES_WINDOW, not upstream's
  // tree of folders) and their search at the left; the
  // Profiler is the dock's tab under the code.
  if (layout === "code") return [GAME_WINDOW, FILES_WINDOW, "find"].includes(id);
  // The game's own: the things at the left, the Inspector at the right.
  return id === SCENE_WINDOW || id === INSPECTOR_WINDOW;
}
const STANDS_FOR: Record<string, () => void> = {
  problems: showProblems,
  [PROFILER_WINDOW]: showProfiler,
  // Upstream's Project (its key, its action) opens the game's files in Code.
  project: () => {
    if (useStudioLayout.getState().layout === "code") toolWindowService().show(FILES_WINDOW);
  },
};

const openWindow = (layout: StudioLayout) => (id: string) => {
  // The list of all conversations opens where the conversation is (a layout kept from before
  // may have it elsewhere, over the game).
  if (id === SESSIONS_WINDOW) {
    const at = useToolWindowLayout.getState().placements[AGENTS_WINDOW];
    const here = useToolWindowLayout.getState().placements[SESSIONS_WINDOW];
    if (at && (here?.anchor !== at.anchor || here?.split !== at.split))
      moveToolWindow(SESSIONS_WINDOW, (at.split ? `${at.anchor}-split` : at.anchor) as ToolWindowSlot);
  }
  if (placed(layout, id)) return true;
  STANDS_FOR[id]?.();
  return false;
};

/** Whether the chrome on screen is one of the game layouts' own. */
export const oursOnScreen = (filter: ChromeFilter | null | undefined): boolean => filter?.titleItem === isOurs;

const OURS = {
  titleItem: isOurs,
  gear: false,
  projectColors: false,
  framed: true,
  hideAllPanels: false,
  keepInView: (id: string) => KEPT.has(id),
} as const;

/** How many decisions an agent that carries a conversation on is told of. */
const CONTEXT_DECISIONS = 8;

/**
 * The game as an agent picking a conversation up needs it: which game, what is on trial
 * (changed on disk and not yet kept), what was decided lately, and the thing picked.
 * Written for the agent, in English, like the files it reads.
 */
export function gameContext(): string {
  const { project, selection, entities } = useStudio.getState();
  const { changes, decisions } = useTrial.getState();
  const lines = [`The game: ${project ?? "not open"}`];
  lines.push(
    changes.length
      ? `On trial (changed on disk, not yet kept): ${changes.map((c) => c.path).join(", ")}`
      : "Nothing is on trial: the files on disk are the kept game.",
  );
  const said: Record<TrialDecision["kind"], string> = {
    kept: "kept",
    putBack: "rejected and put back",
    broughtBack: "brought back after a rejection",
    unkept: "a keep undone",
    valueBack: "a value set by hand undone",
    valueAgain: "a value set by hand redone",
    removed: "a thing taken out of the scene by hand",
    copied: "a thing copied in the scene by hand",
    added: "a new thing made in the scene by hand",
    partAdded: "a part put on a thing by hand (the thing, then the part)",
    partRemoved: "a part taken off a thing by hand (the thing, then the part)",
    thingBack: "a thing taken out or copied, or a part put on or taken off, by hand: undone",
    thingAgain: "a thing taken out or copied, or a part put on or taken off, by hand: redone",
    fileAdded: "a scene or script added to the game",
    fileBack: "a scene or script added to the game: undone, the engine took it back",
    fileAgain: "a scene or script added to the game: redone",
    yours: "edited by hand while on trial, so kept as it is",
  };
  const lately = decisions.slice(-CONTEXT_DECISIONS);
  if (lately.length) {
    lines.push("Decided lately, oldest first:");
    for (const d of lately) lines.push(`- ${said[d.kind]}${d.files.length ? `: ${d.files.join(", ")}` : ""}`);
  }
  const picked = selection ? entities.find((e) => e.id === selection) : undefined;
  if (picked) lines.push(`Picked in the game: ${picked.name ?? picked.id}`);
  return lines.join("\n");
}

/** The game runs and has no thing in it yet. */
const emptyGame = () => {
  const { phase, entities } = useStudio.getState();
  return phase === "ready" && entities.length === 0;
};
let stopWording: (() => void) | null = null;

/** The conversation is worded as ours in both layouts. */
function conversation(layout: StudioLayout): NonNullable<ChromeFilter["conversation"]> {
  // The field already says what to write; the empty conversation says the other way in.
  const ask = tx("Or point at something in the game.");
  return {
    newTitle: "",
    titleMenu: tx("Conversation"),
    // Among the files, the first thing to know is that saving one is enough.
    prompt: layout === "code" ? `${tx("Save a file and the running game takes the change.")} ${ask}` : ask,
    // An agent that waits on an answer is answered here or by its buttons; a game with nothing
    // in it yet has nothing to change: what should be there is asked.
    placeholder: openConversationAsks()
      ? tx("Answer in your own words, or press an answer")
      : emptyGame()
        ? tx("Say what should be here")
        : // The conversation alone has room for both ways in, as the frame's larger field says them.
          layout === "focus"
          ? tx("Say what should change, or point at something in the game.")
          : tx("Say what should change"),
    context: gameContext,
    carryNote: () =>
      useTrial.getState().changes.length
        ? tx("The change on trial stays on trial: it belongs to the game, and the next agent can keep working on it.")
        : undefined,
    scope: false,
    foldRequests: true,
    foldSteps: true,
    askCards: true,
    requestNote,
    turnEnd: TurnEnd,
  };
}

function showChrome(layout: StudioLayout | null) {
  removeFilter?.();
  removeFilter =
    layout === "studio" || layout === "focus"
      ? // Focus keeps the game's surface where it is, out of sight: coming back finds it as it was.
        setChromeFilter({
          ...OURS,
          openWindow: openWindow(layout),
          stripeButton: (id) => STUDIO_STRIPE.has(id),
          bars: false,
          surface: Surface,
          flat: true,
          columnsFrom: COLUMNS_FROM,
          columnsSecond: CONVERSATION_WIDTH,
          windowTitle: (id) => (id === AGENTS_WINDOW ? tx("Conversation") : undefined),
          windowActions: (id) => id !== AGENTS_WINDOW,
          windowControl: conversationControl,
          windowHead: conversationHead,
          conversation: conversation(layout),
        })
      : layout === "code"
        ? // The files of a game: the strips and the status bar keep what a game needs.
          setChromeFilter({
            ...OURS,
            openWindow: openWindow("code"),
            stripeButton: (id) => CODE_STRIPE.has(id),
            statusItem: (id) => CODE_STATUS.has(id),
            moreWindows: false,
            // The column is the column: its switch is in the title bar, not a strip at its side;
            // the files are the left column, and the status is the editors' own line under them.
            rightStripe: false,
            leftStripe: false,
            statusUnderEditors: true,
            // Under the code, the dock's one line, its tabs and the engine's line (code frame 1).
            editorFoot: CodeDock,
            flat: true,
            columnsFrom: COLUMNS_FROM,
            columnsSecond: CONVERSATION_WIDTH,
            // New and earlier conversations are in the title's menu; the strip button hides it.
            windowActions: (id) => id !== AGENTS_WINDOW,
            windowControl: columnControl,
            windowHead: columnHead,
            windowIcon: (id) => (id === AGENTS_WINDOW ? CONVERSATION_ICON : undefined),
            windowTitle: (id) => (id === AGENTS_WINDOW ? tx("Conversation") : id === "find" ? tx("Search") : undefined),
            conversation: conversation("code"),
          })
        : // "Show every tool of the editor underneath" (Settings, the engine's page) is the person's
          // word for upstream's whole editor: a folder that is not a game then gets no filter, so the
          // tools that setting starts have their strip buttons, toolbar and status items. A game's
          // layouts never read it.
          everyTool()
          ? null
          : setChromeFilter(PLAIN);
  useStudioLayout.setState({ layout });
  setContext(LAYOUT_CONTEXT, layout ?? undefined);
  // Distraction Free, kept from a plain folder or an earlier session, is left as a game opens:
  // a plain folder keeps upstream's behaviour until then.
  if ((layout === "studio" || layout === "code") && isDistractionFree()) setDistractionFree(false);
  // A window the layout has no place for, left open from a plain folder or an earlier session,
  // goes as a game opens.
  if (layout) {
    for (const id of Object.values(useToolWindowLayout.getState().visible))
      if (id && !placed(layout, id)) hideToolWindow(id);
  }
  // Panels hidden all at once in an earlier session (a tab's double-click, kept with the
  // project's layout) come back as a game opens: nobody starts with the game out of view.
  if (
    (layout === "studio" || layout === "code") &&
    !Object.values(useToolWindowLayout.getState().visible).some(Boolean)
  ) {
    if (toolWindowsRestorable()) hideAllToolWindows();
    else {
      const current = toolWindowLayoutSnapshot();
      applyToolWindowLayout(layout === "studio" ? studioSnapshot(current) : codeSnapshot(current));
    }
  }
  // The composer's words follow the game (when it gets its first thing, or loses its last), the
  // open conversation (when its agent waits on an answer, or has it) and the language chosen.
  stopWording?.();
  stopWording = null;
  if (layout) {
    const wording = () => `${emptyGame()} ${openConversationAsks()} ${useI18n.getState().locale}`;
    let said = wording();
    const reword = () => {
      if (wording() === said) return;
      said = wording();
      const filter = useChromeFilter.getState().filter;
      if (!filter?.conversation) return;
      removeFilter?.();
      removeFilter = setChromeFilter({ ...filter, conversation: conversation(layout) });
    };
    const offGame = useStudio.subscribe(reword);
    const offAgents = useAgents.subscribe(reword);
    const offWords = useI18n.subscribe(reword);
    stopWording = () => {
      offGame();
      offAgents();
      offWords();
    };
  }
  if (typeof document !== "undefined") {
    if (layout) document.documentElement.dataset[LAYOUT_MARK] = layout;
    else delete document.documentElement.dataset[LAYOUT_MARK];
  }
  // In the Code layout the game is docked beside the files, never a tab among them (one
  // may be left from an earlier version).
  if (layout === "code") void editorService().closeInput?.(DISPLAY_KEY);
  // A conversation opened as a tab would be a file in front of the game.
  // In both layouts there is somewhere to write beside the game.
  if (layout) {
    if (layout === "studio") keepKeysWithGame();
    void executeAction(CHAT_IN_SIDE_WINDOW)
      .catch(() => {})
      .then(composerAtHand);
  }
  holdFocus(layout === "focus");
  stopFollowing?.();
  // A file opened from anywhere (a problem, a search, the agent) is shown: the files are in Code.
  stopFollowing =
    layout === "studio" || layout === "focus"
      ? (editorService().onActiveInputChange?.((input) => {
          if (input && input.kind !== DISPLAY_KIND) setStudioLayout("code");
        }) ?? null)
      : null;
}

/**
 * Focus is the conversation's own window given the whole frame (upstream's Maximize), so it is
 * the same conversation and the same composer as beside the game. Anything that takes the
 * frame back (another window shown, Restore Size) ends Focus.
 */
function holdFocus(on: boolean) {
  stopFocus?.();
  stopFocus = null;
  if (typeof document !== "undefined") {
    if (on) document.documentElement.dataset[FOCUS_MARK] = "";
    else delete document.documentElement.dataset[FOCUS_MARK];
  }
  if (!on) return;
  // The window may not be registered yet when a project opens in Focus: it is given the
  // frame when it is, and only a frame it had can be taken back.
  let had = false;
  const take = () => {
    if (!had && useToolWindowLayout.getState().maximized !== "right") toggleMaximizeToolWindow(AGENTS_WINDOW);
  };
  const offLayout = useToolWindowLayout.subscribe((s) => {
    if (s.maximized === "right") had = true;
    else if (had && useStudioLayout.getState().layout === "focus") leaveFocus();
  });
  const offWindows = useContributions.subscribe(take);
  stopFocus = () => {
    offLayout();
    offWindows();
  };
  take();
}

/** Brings the game into view: it is the Game layout's whole window, and a docked view beside the files. */
export function showDisplay(): Promise<void> {
  const layout = useStudioLayout.getState().layout;
  if (layout === "focus") leaveFocus();
  else if (layout === "code") toolWindowService().show(GAME_WINDOW);
  return Promise.resolve();
}

/**
 * The folder whose windows wait to be arranged: one opened with no tool window layout of its
 * own. Upstream would start it from its default, the Project view at the left, before the
 * engine has said whether the folder is a game. A window shown once stays mounted when a
 * layout hides it, and upstream's Project view reads the clipboard as it mounts and each time
 * the window is focused, which in a game opened only to read stops the page. So such a
 * folder starts with nothing shown, and is arranged once it is known what it is: a game by its
 * own layout (`enterStudioProject`), any other folder by upstream's default
 * (`arrangePlainFolder`). Nothing of upstream's that a game does not show is mounted in it.
 */
let unarranged: string | null = null;

/** Whether `folder` waited to be arranged; it no longer does. */
function arranges(folder: string): boolean {
  const waited = unarranged === folder;
  if (waited) unarranged = null;
  return waited;
}

/**
 * Gives the open folder its first layout (above). Only the folder this window looks at for a
 * game: a project on another machine keeps upstream's default.
 */
export function installFirstLayout(): () => void {
  return provideFirstLayout((scope) => {
    if (scope !== useProject.getState().project?.root) return null;
    unarranged = scope;
    return { visible: {} };
  });
}

/** `folder` is not a game: the plain editor, from upstream's default if it waited to be arranged. */
export function arrangePlainFolder(folder: string) {
  if (arranges(folder)) applyToolWindowLayout(defaultLayoutSnapshot());
}

/** A Coldwave project opened: its remembered layout, Studio the first time. */
export function enterStudioProject(projectRoot: string) {
  root = projectRoot;
  if (useToolWindowLayout.getState().scope !== projectRoot) {
    // The project's tool window layout has not loaded yet; arrange it once it has.
    const off = useToolWindowLayout.subscribe((s) => {
      if (s.scope !== projectRoot) return;
      off();
      if (root === projectRoot) enterStudioProject(projectRoot);
    });
    return;
  }
  const first = arranges(projectRoot);
  const saved = read(projectRoot);
  if (!saved) {
    // Among the files it is laid over what the folder had: upstream's default the first time.
    const code = first ? defaultLayoutSnapshot() : toolWindowLayoutSnapshot();
    applyToolWindowLayout(studioSnapshot(code));
    write(projectRoot, { layout: "studio", kept: { code: codeSnapshot(code) } });
  }
  showChrome(saved?.layout ?? "studio");
}

export function leaveStudioProject() {
  root = null;
  showChrome(null);
}

export function setStudioLayout(layout: StudioLayout) {
  const showing = useStudioLayout.getState().layout;
  if (!root || !showing || showing === layout) return;
  const current = toolWindowLayoutSnapshot();
  const saved = read(root);
  const kept = { ...saved?.kept };
  // Focus is never kept: it is the same every time, and what it was entered from is.
  if (showing !== "focus") kept[showing] = current;
  const next =
    layout === "focus"
      ? focusSnapshot(current)
      : (kept[layout] ?? (layout === "studio" ? studioSnapshot(current) : codeSnapshot(current)));
  if (layout !== "focus") delete kept[layout];
  // The mark goes before the windows move, so the frame given back does not end a Focus being left.
  useStudioLayout.setState({ layout });
  applyToolWindowLayout(next);
  write(root, { layout, kept, ...(layout === "focus" && showing !== "focus" ? { from: showing } : {}) });
  showChrome(layout);
}

export function toggleStudioLayout() {
  const layout = useStudioLayout.getState().layout;
  if (layout) setStudioLayout(layout === "studio" ? "code" : "studio");
}

/** Out of Focus, to the layout it was entered from. */
function leaveFocus() {
  if (root) setStudioLayout(read(root)?.from ?? "studio");
}

/**
 * The column at the right is one thing with two panes, what the work is about over the
 * conversation: it hides, and comes back, whole. Out of Focus, it comes back with the
 * layout it was taken from.
 */
export function toggleColumn() {
  const layout = useStudioLayout.getState().layout;
  if (!layout) return;
  if (layout === "focus") return leaveFocus();
  const top = layout === "code" ? GAME_WINDOW : INSPECTOR_WINDOW;
  const windows = toolWindowService();
  if (windows.isVisible(top) || windows.isVisible(AGENTS_WINDOW)) {
    windows.hide(top);
    windows.hide(AGENTS_WINDOW);
  } else {
    windows.show(top);
    windows.show(AGENTS_WINDOW);
  }
}

/** The conversation takes the window, or gives it back. */
export function toggleFocus() {
  if (useStudioLayout.getState().layout === "focus") leaveFocus();
  else setStudioLayout("focus");
}

/** Test helper. */
export function resetStudioLayout() {
  root = null;
  unarranged = null;
  removeFilter?.();
  removeFilter = null;
  stopWording?.();
  stopWording = null;
  stopFollowing?.();
  stopFollowing = null;
  holdFocus(false);
  useStudioLayout.setState({ layout: null });
}
