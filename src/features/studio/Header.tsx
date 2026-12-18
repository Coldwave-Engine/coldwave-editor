import { PartyPresence } from "./PartyPresence";
import { Mark } from "@/platform/Mark";
import clsx from "clsx";
import { useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { engineFrom, engineRevision } from "@/platform/engineSettings";
import { showContextMenu } from "@/ui";
import { shortcutLabel } from "@/platform/keymap";
import { windowDragRegion } from "@/workbench/window-drag";
import { useProject } from "@/platform/project";
import { useOnlyRead } from "./onlyRead";
import { useReadGame } from "./unrun";
import { GameMenu } from "./GameMenu";
import { RepoCrumb } from "./RepoCrumb";
import { errorStatus, usePause } from "./pause";
import { useProblemCount } from "./problemCount";
import { useAccepted } from "./acceptStep";
import { useNarrowCentre } from "./centre";
import { useStudioLayout, type StudioLayout } from "./layout";
import { useStudio } from "./store";
import { turnUndoable, useTrial } from "./trial";
import { turnUndoWords } from "./turnDone";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import find from "./BarFind.module.css";
import styles from "./Surface.module.css";

const TABS: readonly { layout: StudioLayout; label: string; action: string }[] = [
  { layout: "studio", label: "Game", action: "studio.layout.studio" },
  { layout: "code", label: "Code", action: "studio.layout.code" },
];

/**
 * The game and its scene as crumbs, each a menu, and its two views as one segmented
 * control, at the left of the title bar.
 */
export function HeaderTabs() {
  const tx = useTx();
  const layout = useStudioLayout((s) => s.layout);
  const name = useProject((s) => s.project?.name);
  const crumb = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  if (!layout) return null;
  return (
    <div className={styles.head}>
      <Mark size={18} className={styles.mark} />
      <button
        type="button"
        className={styles.crumb}
        aria-haspopup="menu"
        aria-label={tx`The game ${name ?? ""}`}
        data-testid="studio-game"
        aria-expanded={menu}
        ref={crumb}
        onClick={() => setMenu((now) => !now)}
      >
        <b>{name}</b>
        <Icon name="cd" small />
      </button>
      <GameMenu anchor={crumb} open={menu} onClose={() => setMenu(false)} />
      <SceneName />
      <RepoCrumb />
      <span className={styles.barGap} />
      <div className={kit.modes} role="tablist" aria-label={tx("Views of the game")}>
        {TABS.map((tab) => (
          <button
            key={tab.layout}
            type="button"
            role="tab"
            aria-selected={layout === tab.layout}
            onClick={() => void executeAction(tab.action)}
          >
            {tx(tab.label)}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * In the middle of the title bar: the search of the game's files and the editor's actions,
 * with its key.
 */
export function HeaderFind() {
  const tx = useTx();
  const layout = useStudioLayout((s) => s.layout);
  // A narrow centre column shortens it to its mark and key, as the frame's does.
  const narrow = useNarrowCentre();
  if (!layout) return null;
  const key = shortcutLabel(FIND);
  return (
    <div className={find.findRow}>
      <span className={find.findSpace} {...windowDragRegion} />
      <button
        type="button"
        className={find.find}
        data-find-field=""
        data-narrow={narrow || undefined}
        title={key ? `${tx("Find anything")}  ${key}` : tx("Find anything")}
        aria-label={tx("Search things, assets and actions")}
        onClick={() => void executeAction(FIND)}
      >
        <Icon name="find" small />
        <span className={find.findWords}>{tx("Search things, assets and actions")}</span>
        {key && <span className={kit.kbd}>{key}</span>}
      </button>
      <span className={find.findSpace} {...windowDragRegion} />
    </div>
  );
}

/** What the search in the title bar runs: Find Anything, on ⌘K. */
const FIND = "studio.find.open";

/** Undo and redo of the game's steps, at the right of the title bar. */
export function HeaderSteps() {
  const tx = useTx();
  const layout = useStudioLayout((s) => s.layout);
  // An agent's turn nothing of which is decided is one step to undo, before any on the stack.
  const turn = useTrial((s) => (turnUndoable(s) ? s.changes.map((c) => c.path).join("\n") : null));
  const undo = useTrial((s) => s.undo) + (turn === null ? 0 : 1);
  const redo = useTrial((s) => s.redo);
  // While an Accept is the last step, Undo says that is what it takes back.
  const accepted = useAccepted((a) => (a.step !== null ? a.run : null));
  if (!layout) return null;
  const said = (name: string, action: string, can: boolean, nothing: string) => {
    const key = shortcutLabel(action);
    return can ? (key ? `${name}  ${key}` : name) : nothing;
  };
  return (
    <div className={styles.steps}>
      <PartyPresence />
      <button
        type="button"
        className={kit.ib}
        aria-label={tx("Undo")}
        title={said(
          turn !== null
            ? turnUndoWords(turn.split("\n"), tx)
            : accepted
              ? tx`Undo: you accepted ${accepted}`
              : tx("Undo"),
          "studio.step.undo",
          undo > 0,
          tx("Nothing to undo"),
        )}
        disabled={undo === 0}
        onClick={() => void executeAction("studio.step.undo")}
      >
        <Icon name="undo" />
      </button>
      <button
        type="button"
        className={clsx(kit.ib, styles.fold)}
        aria-label={tx("Redo")}
        title={said(tx("Redo"), "studio.step.redo", redo > 0, tx("Nothing to redo"))}
        disabled={redo === 0}
        onClick={() => void executeAction("studio.step.redo")}
      >
        <Icon name="redo" />
      </button>
    </div>
  );
}

/**
 * The scene being worked in, quietly beside the game's name; a game of several opens the others from it.
 * A game opened only to read names the scene it starts in from its project file (frame w12): its
 * menu lists the scenes named there, and opens none while nothing may run.
 */
function SceneName() {
  const tx = useTx();
  const unrun = useOnlyRead();
  const read = useReadGame((s) => s.game);
  const running = useStudio((s) => s.info?.scenes);
  const engineScene = useStudio((s) => s.scene);
  const ready = useStudio((s) => s.phase === "ready");
  const scenes = unrun ? read?.named : ready ? running : undefined;
  const scene = unrun ? read?.scene : ready ? engineScene : null;
  if (!scene || !scenes || scenes.length < 2) return null;
  const plain = (file: string) => file.replace(/\.toml$/, "");
  return (
    <button
      type="button"
      className={clsx(styles.crumb, styles.crumbQuiet)}
      aria-haspopup="menu"
      aria-label={tx("Scene")}
      title={tx("Scene")}
      data-testid="studio-scene"
      onClick={(e) => {
        const at = e.currentTarget.getBoundingClientRect();
        showContextMenu({ x: at.left, y: at.bottom + 4 }, [
          { kind: "header", label: tx("Scene") },
          ...scenes.map((file) => ({
            kind: "action" as const,
            action: "studio.scene.open",
            // A plain name: the menu tells its rows apart by it.
            arg: file,
            label: plain(file),
            checked: file === scene,
            // Nothing of a game opened to read runs: no scene is opened.
            disabled: unrun,
          })),
          ...(unrun
            ? []
            : [
                { kind: "separator" as const },
                { kind: "action" as const, action: "studio.scene.new", label: tx("New scene…") },
              ]),
        ]);
      }}
    >
      {plain(scene)}
      <Icon name="cd" small />
    </button>
  );
}

/** The Code layout's status bar says how the engine is, in the thread's own words. */
export function EngineStatus() {
  const tx = useTx();
  const layout = useStudioLayout((s) => s.layout);
  const phase = useStudio((s) => s.phase);
  const stopped = useStudio((s) => s.problem !== null);
  // A script that failed part way through a step: the game started, and is held at that step.
  const held = useStudio((s) => s.problem !== null && s.problemAt === "step");
  const step = useStudio((s) => s.step);
  if (!layout) return null;
  return (
    <button type="button" className={styles.statusLink} onClick={() => void executeAction("studio.showDisplay")}>
      {phase === "ready" && held
        ? tx`Stopped at step ${step}`
        : phase === "ready" && !stopped
          ? tx("Starts")
          : phase === "starting"
            ? tx("Starting")
            : tx("Does not start")}
    </button>
  );
}

/** Which engine serves the game: its version, and where it was found when pointed at. */
export function EngineInUse() {
  const tx = useTx();
  const layout = useStudioLayout((s) => s.layout);
  const engine = useStudio((s) => s.engine);
  if (!layout || !engine) return null;
  const revision = engineRevision(engine.version);
  const from = engineFrom(engine.from);
  return (
    <button
      type="button"
      className={styles.statusLink}
      data-testid="studio-engine-in-use"
      title={[from, engine.frost].filter(Boolean).join(": ")}
      onClick={() => void executeAction("file.settings", "engine")}
    >
      {revision ? tx`Engine ${revision}` : tx("Engine")}
    </button>
  );
}

/** And what the engine finds wrong in the game's files; it opens the list. */
export function ProblemsStatus() {
  const tx = useTx();
  const layout = useStudioLayout((s) => s.layout);
  // The same count as the dock under the game, from the same place.
  const { errors, warnings } = useProblemCount();
  const pause = usePause((s) => s.pause);
  if (!layout) return null;
  // A script held where it raised an error is the problem; a stop is never "No problems".
  const held = errorStatus(pause);
  if (held)
    return (
      <button type="button" className={styles.statusLink} onClick={() => void executeAction("studio.pause.frame", 0)}>
        {held}
      </button>
    );
  if (pause && errors === 0) return null;
  const said = errors
    ? errors === 1
      ? tx("1 problem")
      : tx`${errors} problems`
    : warnings
      ? warnings === 1
        ? tx("No problems, 1 warning")
        : tx`No problems, ${warnings} warnings`
      : tx("No problems");
  return (
    <button type="button" className={styles.statusLink} onClick={() => void executeAction("studio.showProblems")}>
      {said}
    </button>
  );
}
