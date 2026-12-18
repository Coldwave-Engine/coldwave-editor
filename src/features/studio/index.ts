import "@/styles/displayFont.css";
/**
 * The Studio workspace: what a Coldwave project opens into. The game is served by the
 * engine tool; here are its Scene, its Display with the transport and timeline, and its
 * Inspector, plus the Studio and Code layouts.
 */
import { registerActions } from "@/platform/actions";
import { playIfWished } from "./playOpened";
import { installAgentBalloons } from "./agentBalloon";
import { getContext, setContext } from "@/platform/context";
import { registerKeyClaim } from "@/platform/keymap";
import { useProject } from "@/platform/project";
import { installPaint, usePaint } from "./paint";
import { installLibrary } from "./library";
import { installNarrow } from "./narrow";
import { installTrustBanner } from "./trustBanner";
import { installTuning } from "./tuning";
import { installUi } from "./uiTree";
import { installClips } from "./clipStore";
import { isAsset } from "./gameFiles";
import { useDock } from "./dock";
import { registerFileDropHandler } from "@/workbench/fileDrop";
import { installPick } from "./pick";
import { installMove3d } from "./move3d";
import { installEye } from "./ownEye";
import { installArrival } from "./arrival";
import { installPasses } from "./passes";
import { installSunPreview } from "./sunPreview";
import { installExportLeave } from "./exportLeave";
import { installStopsSeen } from "./stopsSeen";
import { installCodeOpens } from "./codeOpens";
import { installOpenAt } from "./openAt";
import { installNewRun } from "./newRunWatch";
import { installGone } from "./gone";
import { installUnwritable } from "./unwritableDock";
import { installView } from "./view";
import { installWideView } from "./wideView";
import { installAhead } from "./ahead";
import { installPad } from "./pad";
import { installSound } from "./sound";
import { installViewer } from "./viewer";
import { installKitIcons } from "./kitIcons";
import { installWhy } from "./why";
import {
  registerEditorKind,
  registerMenuGroup,
  registerOverlay,
  registerStatusItem,
  registerTitleItem,
  registerToolWindow,
  toolWindowService,
  type EditorInput,
} from "@/workbench/contributions";
import { lazyComponent } from "@/ui";
import {
  CAN_REDO_CONTEXT,
  CAN_UNDO_CONTEXT,
  PAINTING_CONTEXT,
  STOPPED_CONTEXT,
  PICKED_CONTEXT,
  RUNNING_CONTEXT,
  studioActions,
  OVER_GAME_CONTEXT,
  TYPING_CONTEXT,
} from "./actions";
import { turnUndoable, useTrial } from "./trial";
import { sayAsking } from "./askingNote";
import { followPick, pickMade } from "./things";
import { installPointer } from "./handles";
import { FIT, installSpaceDrag, look } from "./lens";
import { executeAction } from "@/platform/actions";
import {
  arrangePlainFolder,
  enterStudioProject,
  installFirstLayout,
  leaveStudioProject,
  useStudioLayout,
} from "./layout";
import { ColumnSwitches } from "./ColumnSwitches";
import { watchHandModes } from "./handModes";
import { watchSharedHands } from "./sharedHands";
import { watchKeptConversation } from "./keptConversation";
import { watchOwnCopy } from "./ownCopy";
import { watchHands } from "./party";
import { watchHandWrites } from "./hands";
import { ShipBar } from "./ShipBar";
import { watchAskTimes } from "@/features/agents/session/AskCard";
import { EngineInUse, EngineStatus, HeaderFind, HeaderSteps, HeaderTabs, ProblemsStatus } from "./Header";
import { installShip } from "./ship";
import { installPhone } from "./phone";
import { installEngineSwitch } from "./engineSwitch";
import {
  DISPLAY_KIND,
  FILES_WINDOW,
  GAME_WINDOW,
  INSPECTOR_WINDOW,
  OWN_KEYS,
  PROJECT_CONTEXT,
  SCENE_WINDOW,
} from "./model";
import { installLiveReads } from "./live";
import { installInput } from "./input";
import { installGameCheck } from "./problems";
import { installFusion } from "./fusionStore";
import { installFusionCode } from "./fusionCodeStore";
import { installGameTest } from "./gameTest";
import { installStepCost, PROFILER_WINDOW } from "./stepCost";
import { installGameEvents } from "./gameEvents";
import { installWatch } from "./watch";
import { installLaneWhy } from "./pointWhy";
import { installPauseWatches } from "./stopWatches";
import { installDock } from "./dock";
import { installPace } from "./gamePace";
import { installTestRuns } from "./testRuns";
import { installBreakpoints } from "./breakpoints";
import { installStopInCode } from "./PauseInCode";
import { usePause } from "./pause";
import { installSaid } from "./said";
import { installLuau } from "./luau";
import { installReloadOnSave } from "./reload";
import { installPictureKeeping } from "./remember";
import { installTrial } from "./trial";
import { watchTrialFiles } from "./trialFiles";
import { installCodeTabSays } from "./CodeTabSays";
import { installTrialLines } from "./trialLines";
import { installCodeInline } from "./codeInline";
import { installParting } from "./parting";
import { installUndoThrough } from "./undoThrough";
import { installTextHistory } from "./textHistory";
import { installShipSays } from "./shipSays";
import { installQuietTools } from "./quietTools";
import { provideConversationFoot } from "@/workbench/agentTurns";
import { ChangeEntry } from "./BeforeAfter";
import { installGameContext } from "./context";
import { detectProject, useStudio } from "./store";
import { installFreshGame } from "./freshGame";
import { onlyRead } from "./onlyRead";
import { readGame } from "./unrun";
import { makeTakesDrop } from "./make/handStore";
import { listContext } from "./listKeys";
import { installRunReset } from "./runReset";

const DisplayEditor = lazyComponent<{ input: EditorInput }>(() =>
  import("./DisplayEditor").then((m) => m.DisplayEditor),
);

export function activate(): () => void {
  let pill: (() => void) | null = null;
  /** Takes down what an open game put up in the window. */
  const drop = () => {
    pill?.();
    pill = null;
  };
  // Opens overlap (a trust answered and Open and run both look at the folder again): only the
  // newest one may take down or put up the game's window, never one it has overtaken.
  let opening = 0;
  const open = async (root: string | null) => {
    const mine = ++opening;
    drop();
    leaveStudioProject();
    setContext(PROJECT_CONTEXT, false);
    // The game's window is put up as soon as the folder is found to be a game, before the game
    // has started: a big game in C# takes seconds to compile, and the window says so meanwhile.
    let entered = false;
    const enter = () => {
      if (entered || !root || mine !== opening) return;
      entered = true;
      setContext(PROJECT_CONTEXT, true);
      // The switch exists only while a game is open, so other folders keep their toolbar.
      const tabs = registerTitleItem({
        id: "studio.layout",
        title: "The game and its views",
        align: "left",
        priority: 100,
        component: HeaderTabs,
      });
      // The search stands in the middle of what the two sides leave.
      const find = registerTitleItem({
        id: "studio.find",
        title: "Search files and actions",
        align: "left",
        priority: 200,
        component: HeaderFind,
      });
      const steps = registerTitleItem({
        id: "studio.steps",
        title: "Undo and redo",
        align: "right",
        priority: -20,
        component: HeaderSteps,
      });
      const ship = registerTitleItem({
        id: "studio.ship",
        title: "Where the game goes",
        align: "right",
        priority: -5,
        component: ShipBar,
      });
      const column = registerTitleItem({
        id: "studio.column",
        title: "The column and the conversation alone",
        align: "right",
        priority: 10,
        component: ColumnSwitches,
      });
      // Who is in the game: asked again when one of the editor's conversations changes.
      const hands = watchHands();
      // What each hand changed, for its lane and its name in the picture.
      const handWrites = watchHandWrites();
      // Each agent's hand holds its conversation's mode: a planning one is refused every write.
      const modes = watchHandModes();
      // And Plans only says of itself what this engine makes true (a token per hand, or not).
      const shared = watchSharedHands();
      // A new conversation may start in its own copy of the game where the engine makes copies.
      const ownCopy = watchOwnCopy();
      // How long each ask has waited, from when this window saw it arrive.
      const askTimes = watchAskTimes();
      // The conversation the game showed last is in its column again (after a restart too).
      const conversation = watchKeptConversation(root);
      // File › New, and the New menu of the project's files: a scene or a script of the game.
      const added = registerMenuGroup({
        id: "studio.new",
        menus: ["new"],
        order: 1,
        items: () =>
          useStudio.getState().phase === "ready"
            ? [
                { kind: "action", action: "studio.scene.new", label: "Game Scene" },
                { kind: "action", action: "studio.script.new", label: "Game Script" },
              ]
            : [],
      });
      pill = () => {
        tabs();
        find();
        steps();
        column();
        hands();
        handWrites();
        modes();
        shared();
        ownCopy();
        ship();
        askTimes();
        conversation();
        added();
      };
      enterStudioProject(root);
    };
    const found = await detectProject(root, enter);
    if (mine !== opening) return;
    if (!found || !root) {
      if (entered) {
        drop();
        leaveStudioProject();
        setContext(PROJECT_CONTEXT, false);
      } else if (root) arrangePlainFolder(root);
      return;
    }
    enter();
    void playIfWished();
    // Opened only to read: what the editor shows of it comes from its text.
    if (onlyRead()) void readGame(root);
  };
  const dispose = [
    // A folder opened for the first time shows nothing of upstream's until it is known to be a game or not.
    installFirstLayout(),
    // Capture a closing game's last canvas before the project listener resets its feed (home frame 4).
    installArrival(),
    useProject.subscribe((s, prev) => {
      // A folder that may now run (or may no longer) is looked at again, as one just opened.
      const answered = s.project?.trusted !== prev.project?.trusted;
      if (s.project?.root !== prev.project?.root || answered) void open(s.project?.root ?? null);
    }),
    useStudio.subscribe((s) => {
      setContext(RUNNING_CONTEXT, s.phase === "ready");
      setContext(PICKED_CONTEXT, s.selection !== null);
    }),
    // Undo and redo over the game are keymap entries; they stand aside for text being typed
    // and when there is no step to move.
    useTrial.subscribe((s, was) => {
      setContext(CAN_UNDO_CONTEXT, s.undo > 0 || turnUndoable(s));
      setContext(CAN_REDO_CONTEXT, s.redo > 0);
      // A decision about to be undone or redone is asked about in the dock's line.
      if (s.asking !== was.asking) sayAsking(s.asking);
    }),
    typingContext(),
    listContext(),
    // A change begun by a key (G, S) starts where the pointer is.
    installPointer(),
    // A copy just made is picked once the scene has loaded again.
    useStudio.subscribe((s, was) => {
      if (s.entities !== was.entities) pickMade();
      // The pick stays on its thing when a scene loaded again numbers things afresh.
      if (s.entities !== was.entities || s.selection !== was.selection) followPick();
      // A game that plays, or another game, is seen whole.
      if ((s.playing && !was.playing) || s.project !== was.project) look(FIT, null);
    }),
    // Space held over the paused game moves the view when dragged; let go without a drag, it plays.
    registerKeyClaim((e) => e.code === "Space" && spaceIsOurs(e)),
    installSpaceDrag(spaceIsOurs, () => void executeAction("studio.game.playPause")),
    installReloadOnSave(),
    installBreakpoints(),
    installStopInCode(),
    installSaid(),
    usePause.subscribe((s) => setContext(STOPPED_CONTEXT, s.pause !== null)),
    // Keys of the game while it has the keyboard, and Escape over text typed into a field,
    // are theirs before they are shortcuts.
    registerKeyClaim(
      (e) => !e.metaKey && !e.ctrlKey && e.target instanceof Element && e.target.closest(`[${OWN_KEYS}]`) !== null,
    ),
    // Escape in an open menu closes the menu; it does not let go of the picked thing behind it.
    registerKeyClaim(
      (e) => e.key === "Escape" && e.target instanceof Element && e.target.closest('[role="menu"]') !== null,
    ),
    // Cmd/Ctrl+Enter in a value's field writes it to the scene at once: the field's, not play's.
    registerKeyClaim(
      (e) =>
        (e.metaKey || e.ctrlKey) &&
        e.key === "Enter" &&
        e.target instanceof Element &&
        e.target.closest("[data-studio-field]") !== null,
    ),
    installGameCheck(),
    installFusion(),
    installFusionCode(),
    installShip(),
    installPhone(),
    installEngineSwitch(),
    installGameTest(),
    installStepCost(),
    installRunReset(),
    installGameEvents(),
    installWatch(),
    installLaneWhy(),
    installPauseWatches(),
    installDock(),
    installPace(),
    installTestRuns(),
    installInput(),
    installLuau(),
    installPictureKeeping(),
    installTrial(),
    watchTrialFiles(),
    installTrialLines(),
    installCodeInline(),
    installParting(),
    installCodeTabSays(),
    installUndoThrough(),
    installTextHistory(),
    installShipSays(),
    installQuietTools(),
    installPaint(),
    installLibrary(),
    installNarrow(),
    installTrustBanner(),
    installTuning(),
    installUi(),
    installClips(),
    // Pictures, sounds and fonts dropped on the Game layout of a running game come into its folder.
    registerFileDropHandler((paths) => {
      if (useStudioLayout.getState().layout !== "studio" || useStudio.getState().phase !== "ready") return false;
      if (!paths.length || !paths.every(isAsset)) return false;
      // On Make with nothing asked, the file comes in by hand, to be seen before it is kept.
      if (makeTakesDrop()) {
        void executeAction("studio.make.hand.choose", { path: paths[0] });
        return true;
      }
      if (useDock.getState().panel !== "assets") void executeAction("studio.assets.show");
      void executeAction("studio.assets.bringIn", { paths });
      return true;
    }),
    installWhy(),
    installPick(),
    installMove3d(),
    installEye(),
    installPasses(),
    installSunPreview(),
    installSound(),
    // Every way to a file of the game that is not text opens it in the viewer, never as bytes.
    installViewer(),
    installPad(),
    installOpenAt(),
    installExportLeave(),
    installStopsSeen(),
    installCodeOpens(),
    installNewRun(),
    // The picked thing the game's scene took away: let go, and the dock says so.
    installGone(),
    // A game whose folder cannot be written: said once when it opens.
    installUnwritable(),
    // Another game opened starts clean: no panel, tool, layout or sentence of the last one.
    installFreshGame(),
    // The camera's rectangle with each picture, and a wider part of the world asked for while paused.
    installView(),
    installWideView(),
    installAhead(),
    usePaint.subscribe((s) => setContext(PAINTING_CONTEXT, s.entity !== null)),
    installGameContext(),
    provideConversationFoot(ChangeEntry),
    // The picked thing is on show in the docked inspector, or in its card in the Game layout.
    installLiveReads(
      () => toolWindowService().isVisible(INSPECTOR_WINDOW) || useStudioLayout.getState().layout === "studio",
    ),
    registerToolWindow({
      id: SCENE_WINDOW,
      title: "Scene",
      icon: "layout",
      anchor: "left",
      order: 0.2,
      stripe: "onUse",
      component: lazyComponent(() => import("./SceneView").then((m) => m.SceneView)),
    }),
    registerToolWindow({
      id: INSPECTOR_WINDOW,
      title: "Inspector",
      icon: "sliders",
      anchor: "right",
      order: 0.2,
      stripe: "onUse",
      component: lazyComponent(() => import("./ContextPane").then((m) => m.ContextPane)),
    }),
    registerToolWindow({
      id: PROFILER_WINDOW,
      title: "Profiler",
      icon: "toolwindow-profiler",
      anchor: "bottom",
      order: 26,
      stripe: "onUse",
      component: lazyComponent(() => import("./StepProfiler").then((m) => m.StepProfiler)),
    }),
    registerToolWindow({
      id: FILES_WINDOW,
      title: "Files",
      icon: "folder",
      anchor: "left",
      order: 0.1,
      component: lazyComponent(() => import("./CodeFiles").then((m) => m.CodeFiles)),
    }),
    registerToolWindow({
      id: GAME_WINDOW,
      title: "Game",
      icon: "preview-only",
      anchor: "right",
      order: 0.1,
      component: lazyComponent(() => import("./DisplayEditor").then((m) => m.GameView)),
    }),
    registerStatusItem({ id: "studio.engine", align: "left", priority: 20, component: EngineStatus }),
    registerStatusItem({ id: "studio.problems", align: "left", priority: 19, component: ProblemsStatus }),
    registerStatusItem({ id: "studio.engineInUse", align: "right", priority: 1, component: EngineInUse }),
    // Kept so a tab left open by an earlier version still draws until the Code layout closes it.
    registerEditorKind({
      kind: DISPLAY_KIND,
      component: DisplayEditor,
      title: () => "Game",
      icon: () => "preview-only",
      keepAlive: true,
      singleton: true,
    }),
    registerActions(studioActions(() => open(useProject.getState().project?.root ?? null))),
    // An agent's balloon says only what is still so, and never over the conversation's column.
    installAgentBalloons(),
    // The kit's marks for the rows of menus (the Things pane's +).
    installKitIcons(),
    // The name card for a new scene or script, over the window.
    registerOverlay({
      id: "studio.naming",
      component: lazyComponent(() => import("./NameCard").then((m) => m.NameCardHost)),
    }),
    // The card about a file of the game: renamed, looked up, removed.
    registerOverlay({
      id: "studio.fileCard",
      component: lazyComponent(() => import("./FileCard").then((m) => m.FileCardHost)),
    }),
  ];
  void open(useProject.getState().project?.root ?? null);
  return () => {
    for (const d of dispose) d();
    pill?.();
    leaveStudioProject();
    setContext(PROJECT_CONTEXT, false);
  };
}

/** Keeps the typing context: whether the focus is in a field, a text area or an editor. */
function typingContext(): () => void {
  const note = () =>
    setContext(TYPING_CONTEXT, !!document.activeElement?.closest("input, textarea, [contenteditable]"));
  document.addEventListener("focusin", note);
  document.addEventListener("focusout", note);
  note();
  return () => {
    document.removeEventListener("focusin", note);
    document.removeEventListener("focusout", note);
  };
}

/** Space is the game view's while the pointer is over a paused game and no text or game key takes it. */
function spaceIsOurs(e: KeyboardEvent): boolean {
  const ctx = getContext();
  const state = useStudio.getState();
  if (!ctx[OVER_GAME_CONTEXT] || ctx[TYPING_CONTEXT] || state.playing || state.phase !== "ready") return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return !(e.target instanceof Element && e.target.closest(`[${OWN_KEYS}], button, [role="menuitem"]`));
}
