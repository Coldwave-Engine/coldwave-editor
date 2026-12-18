/**
 * The drawer of changes, between the bar of a change on trial and the composer while the two
 * games are compared: each file on trial with how many lines it differs by, opening to the
 * lines themselves (taken out, put in), and Not this one and Keep for that file alone, each one
 * step that Undo takes back. A file decided stays as a row that says so, with its way back on
 * trial while its step is the one Undo would take; the foot says what Undo would take back.
 * The counts and the two texts are the host's; nobody's name is on a file (who changed it is
 * not known).
 */
import { useEffect, useMemo } from "react";
import clsx from "clsx";
import type { EngineTrialChange } from "@/platform/ipc";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { editorService } from "@/workbench/contributions";
import {
  countsOf,
  decidedFiles,
  firstLine,
  toggleFile,
  useTrialFiles,
  verdictFor,
  type DecidedFile,
  type ReadText,
  type Verdict,
} from "./trialFiles";
import { useGameTest } from "./gameTest";
import { undoWords } from "./undoWords";
import { turnUndoable, useTrial } from "./trial";
import { turnUndoWords } from "./turnDone";
import { useStudio } from "./store";
import styles from "./Review.module.css";

/** How many files are opened by themselves when the drawer first shows: a small change is read at once. */
const OPENED_AT_FIRST = 2;

function Lines({ read }: { read: ReadText | undefined }) {
  const tx = useTx();
  if (!read) return <p className={styles.note}>{tx("Reading the file as it was kept")}</p>;
  if ("problem" in read) return <p className={styles.note}>{read.problem}</p>;
  if (!read.said.text) {
    return <p className={styles.note}>{tx("Not text, or too long to show: only that it differs is known.")}</p>;
  }
  if (read.lines === null) {
    return <p className={styles.note}>{tx("The two differ in more lines than are shown here.")}</p>;
  }
  if (read.lines.length === 0) {
    return <p className={styles.note}>{tx("No line differs: only the ends of its lines do.")}</p>;
  }
  return (
    <div className={styles.lines} role="list">
      {read.lines.map((l) => (
        <div key={`${l.sign}${l.line}`} className={styles.line} data-sign={l.sign} role="listitem">
          <i>{l.line}</i>
          <u aria-label={l.sign === "+" ? tx("put in") : tx("taken out")}>{l.sign}</u>
          <span>{l.text}</span>
        </div>
      ))}
    </div>
  );
}

/** What the test says of the run with the change, under a file's lines. */
function Said({ verdict, goTo }: { verdict: Verdict; goTo: (line: number) => void }) {
  const tx = useTx();
  if (verdict.passes) {
    return (
      <div className={styles.verdict} data-verdict="passes">
        <Icon name="okc" small />
        <span>{tx("The run still passes: nothing in it differs.")}</span>
      </div>
    );
  }
  const { step, what, by } = verdict;
  return (
    <div className={styles.verdict} data-verdict="differs">
      <Icon name="edit" small />
      <span>
        {tx`The run differs from step ${step}: ${what}; last written by`}{" "}
        <button
          type="button"
          className={styles.where}
          title={tx("Go to this line in Code")}
          onClick={() => goTo(Number(by.slice(by.lastIndexOf(":") + 1)))}
        >
          {by}
        </button>
        .
      </span>
    </div>
  );
}

export function TrialDrawer() {
  const tx = useTx();
  const changes = useTrial((s) => s.changes);
  const comparing = useTrial((s) => s.comparing);
  const busy = useTrial((s) => s.busy);
  const counts = useTrialFiles((s) => s.counts);
  const open = useTrialFiles((s) => s.open);
  const texts = useTrialFiles((s) => s.texts);
  const since = useTrialFiles((s) => s.since);
  const noted = useTrialFiles((s) => s.noted);
  const test = useGameTest((s) => s.result);
  const top = useTrialFiles((s) => s.top);
  const turn = useTrial(turnUndoable);
  const project = useStudio((s) => s.project);
  const shown = comparing && changes.length > 0;
  // A small change is read as soon as the drawer shows.
  useEffect(() => {
    if (!shown) return;
    const { open } = useTrialFiles.getState();
    if (open.length > 0) return;
    for (const c of useTrial.getState().changes.slice(0, OPENED_AT_FIRST)) toggleFile(c.path);
  }, [shown]);
  // Decided by themselves since this change came on trial, however each was decided.
  const decided = useMemo(
    () =>
      decidedFiles(
        noted,
        since,
        changes.map((c) => c.path),
      ),
    [noted, since, changes],
  );
  if (!shown) return null;
  const own = project?.replace(/^.*[\\/]/, "") ?? null;
  const folder = project?.replace(/\\/g, "/").replace(/\/[^/]*$/, "") ?? "";
  const goTo = (path: string, line: number | null) =>
    void editorService().openFile(`${folder}/${path}`, {
      focus: true,
      ...(line ? { selection: { line: line - 1, col: 0 } } : {}),
    });
  // Every file of this change in path order: those on trial, and those decided by themselves.
  const rows: (EngineTrialChange | DecidedFile)[] = [...changes, ...decided].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  const undoKey = shortcutLabel("studio.step.undo");
  return (
    <div
      className={styles.drawer}
      data-trial-drawer=""
      data-trial-foot=""
      role="group"
      aria-label={tx("The changes on trial")}
    >
      <div className={styles.changes}>
        {rows.map((c) => {
          const path = c.path;
          if (c.kind === "kept" || c.kind === "putBack") {
            // Decided by itself: what was done with it, and the way back while Undo would take it back.
            const isTop = top !== null && top.kind === c.kind && top.files.includes(path);
            return (
              <div key={path} className={styles.change} data-decided={c.kind} data-path={path}>
                <div className={styles.changeHead}>
                  <Icon name={c.kind === "kept" ? "check" : "reset"} small className={styles.mark} />
                  <button
                    type="button"
                    className={styles.where}
                    title={tx("Go to this file in Code")}
                    onClick={() => goTo(path, null)}
                  >
                    {path}
                  </button>
                  <span className={kit.q}>{c.kind === "kept" ? tx("kept") : tx("put back as it was")}</span>
                  <span className={kit.grow} />
                  {isTop && (
                    <button
                      type="button"
                      className={clsx(kit.btn, kit.quiet, styles.act)}
                      disabled={busy}
                      onClick={() => void executeAction("studio.step.undo", { sure: true })}
                    >
                      {tx("Back on trial")}
                    </button>
                  )}
                </div>
              </div>
            );
          }
          const isOpen = open.includes(path);
          const read = texts[path];
          const line = isOpen ? firstLine(read) : null;
          const count = countsOf(counts, path);
          const verdict = verdictFor(test, path, own);
          return (
            <div key={path} className={styles.change} data-change={path}>
              <div className={styles.changeHead}>
                <button
                  type="button"
                  className={styles.fold}
                  aria-expanded={isOpen}
                  aria-label={isOpen ? tx`Fold the lines of ${path}` : tx`Show the lines of ${path}`}
                  onClick={() => toggleFile(path)}
                >
                  <Icon name={isOpen ? "cd" : "cr"} small />
                </button>
                <button
                  type="button"
                  className={styles.where}
                  title={tx("Go to this file in Code")}
                  onClick={() => goTo(path, line)}
                >
                  {line ? `${path}:${line}` : path}
                </button>
                {c.kind !== "changed" && (
                  <span className={kit.q}>{c.kind === "added" ? tx("added") : tx("removed")}</span>
                )}
                {count && <span className={styles.counts}>{count}</span>}
                <span className={kit.grow} />
                <button
                  type="button"
                  className={clsx(kit.btn, kit.quiet, styles.act)}
                  disabled={busy}
                  title={tx`${path} is put back as it was kept; the rest stays on trial.`}
                  onClick={() => void executeAction("studio.trial.putBackFile", { path })}
                >
                  {tx("Not this one")}
                </button>
                <button
                  type="button"
                  className={clsx(kit.btn, styles.act)}
                  disabled={busy}
                  title={tx`${path} becomes the game; the rest stays on trial.`}
                  onClick={() => void executeAction("studio.trial.keepFile", { path })}
                >
                  {tx("Keep")}
                </button>
              </div>
              {isOpen && <Lines read={read} />}
              {verdict && <Said verdict={verdict} goTo={(line) => goTo(path, line)} />}
            </div>
          );
        })}
      </div>
      {turn ? (
        // Nothing of the agent's turn is decided: one step of Undo takes all of it back.
        <div className={styles.drawerFoot} data-undo-foot="turn">
          <Icon name="undo" small />
          <span>
            {turnUndoWords(
              changes.map((c) => c.path),
              tx,
            )}
          </span>
          {undoKey && <span className={kit.kbd}>{undoKey}</span>}
          <span className={styles.forTurn}>{tx("one step for the turn")}</span>
        </div>
      ) : (
        top && (
          <div className={styles.drawerFoot} data-undo-foot="">
            <Icon name="undo" small />
            <span>{undoWords(top, tx)}</span>
            {undoKey && <span className={kit.kbd}>{undoKey}</span>}
          </div>
        )
      )}
    </div>
  );
}
