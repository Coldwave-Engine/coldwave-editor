/**
 * The tabs of the dock line that open a panel over the lanes: the copies' Landing, the game's own test, with how
 * many recorded runs pass, and the Profiler. The Saves tab is the saves' own (SavesPanel).
 */
import { useEffect } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { readCopies, useCopies } from "./copies";
import { toggleDock, useDock } from "./dock";
import { waitingOf } from "./landing";
import { useGameTest } from "./gameTest";
import { useStudioLayout } from "./layout";
import { recordedCount } from "./testRecorded";
import styles from "./Surface.module.css";

/** The game's own test in the dock line: how many recorded runs pass; it opens the Tests panel. */
export function TestsTab() {
  const tx = useTx();
  const result = useGameTest((s) => s.result);
  const running = useGameTest((s) => s.running);
  const open = useDock((s) => s.panel === "tests");
  // Of the runs that played a recording: a file with none is in no count.
  const counted = result ? recordedCount(result) : null;
  const said = counted && counted.played > 0 ? `${counted.passing}/${counted.played}` : null;
  return (
    <button
      type="button"
      className={styles.dockTab}
      aria-busy={running || undefined}
      aria-expanded={open}
      data-on={open || undefined}
      data-failed={result && result.failed > 0 ? "" : undefined}
      title={result ? result.line : undefined}
      onClick={() => (open ? toggleDock("tests") : void executeAction("studio.tests.show"))}
    >
      {tx("Tests")}
      {said && (
        <>
          {" "}
          <span className={styles.dockCount}>{said}</span>
        </>
      )}
    </button>
  );
}

/** The Profiler in the dock line: it opens over the lanes, and shuts again. */
export function ProfilerTab() {
  const tx = useTx();
  const open = useDock((s) => s.panel === "profiler");
  // Where a picture's time goes is the Profiler's too: its tab stands pressed (rest frame 9).
  const pace = useDock((s) => s.panel === "pace" || s.panel === "behind" || s.panel === "self");
  const layout = useStudioLayout((s) => s.layout);
  return (
    <button
      type="button"
      className={styles.dockTab}
      aria-expanded={layout === "studio" ? open : undefined}
      data-on={open || pace || undefined}
      // Folded under the dock's "…" in a window under 760 (GameDockTabs.module.css).
      data-dock-fold=""
      onClick={() =>
        layout === "studio" && open ? toggleDock("profiler") : void executeAction("studio.profiler.show")
      }
    >
      {tx("Profiler")}
    </button>
  );
}

/**
 * The copies' Landing in the dock line, first (agents frame 7), with how many copies have a change
 * not landed; it opens over the lanes. A game with no copy and no landing has no tab, nor an
 * engine from before copies. The copies are asked when the game's window comes and every five
 * seconds after (copy.list: 0.13 ms in the engine); Party and the open panel ask each second.
 */
export function LandingTab() {
  const tx = useTx();
  const open = useDock((s) => s.panel === "landing");
  const copies = useCopies((s) => s.copies);
  const any = useCopies((s) => (s.copies?.length ?? 0) > 0 || s.log.length > 0);
  useEffect(() => {
    void readCopies();
    const timer = setInterval(() => void readCopies(), 5000);
    return () => clearInterval(timer);
  }, []);
  if (!any) return null;
  const waiting = waitingOf(copies);
  return (
    <button
      type="button"
      className={styles.dockTab}
      aria-expanded={open}
      data-on={open || undefined}
      data-testid="landing-tab"
      onClick={() => toggleDock("landing")}
    >
      {tx("Landing")}
      {waiting > 0 && (
        <>
          {" "}
          <span className={styles.dockCount}>{waiting}</span>
        </>
      )}
    </button>
  );
}
