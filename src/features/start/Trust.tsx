/**
 * The one question Coldwave asks of a game folder from elsewhere (home.html, w11): may it run?
 * Its scripts run as it loads and every step while it plays, so a folder opened from outside
 * the editor is asked about once, in the kit's dialog, with what the file system says of it
 * (nothing is run to say it). Games the editor made are trusted as they are made and never
 * asked. A folder with no project file is not a game and is not asked: the landing says so in
 * one line, unless its game is one level down (`below.ts`), which is opened, or chosen from.
 *
 * Enter is the safe answer (only read its files: it opens with nothing running); ⌘⏎ opens and
 * runs it; Escape and the close button open nothing. Everything behind the question is inert.
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { tx as say, useTx } from "@/platform/i18n";
import { call, commands, type TrustStatus } from "@/platform/ipc";
import { readFacts, type FolderFacts } from "@/platform/gameFolder";
import { useProject } from "@/platform/project";
import { isRemoteRoot } from "@/platform/remote";
import type { ProjectTrustScope } from "@/platform/projectTrust";
import { invokeLocal } from "@/platform/tauriCore";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { forgetBelow, lookBelow } from "./below";
import { tildify, useStart } from "./model";
import styles from "./Trust.module.css";

type Answer = "run" | "read" | "none";

interface Question {
  facts: FolderFacts | null;
  scope: ProjectTrustScope;
  answer: ((answer: Answer) => void) | null;
}

export { readFacts, type FolderFacts };

export const useTrustQuestion = create<Question>(() => ({ facts: null, scope: "current", answer: null }));

/** How many of a game's scripts the question names before "and N more". */
const NAMED = 2;
/** Whether the folder's answer is already decided (yes or only reading), as upstream's store keeps it. */
async function decided(path: string, scope: ProjectTrustScope): Promise<boolean> {
  const status = await (scope === "local"
    ? invokeLocal<TrustStatus>("project_trust_status", { path })
    : call(commands.projectTrustStatus(path)));
  return status.decided;
}

async function keep(path: string, trusted: boolean, scope: ProjectTrustScope) {
  if (scope === "local") await invokeLocal("project_trust_set", { path, trusted, folder: false });
  else {
    await call(commands.projectTrustSet(path, trusted, false));
    if (isRemoteRoot(path)) await call(commands.remoteTrustSet(trusted));
  }
}

/**
 * The project trust prompt Coldwave gives the platform: true opens the folder (run, or only
 * read), false opens nothing.
 */
export async function askToRun(path: string, scope: ProjectTrustScope): Promise<boolean> {
  // A folder with no project file whose game is one level down, answered for or not: that
  // folder is opened instead, or several are offered.
  forgetBelow();
  const folder = tildify(path, useStart.getState().home);
  if (await lookBelow(path, folder)) {
    useStart.setState({ error: null });
    return false;
  }
  if (await decided(path, scope)) return true;
  const facts = await readFacts(path);
  if (!facts) {
    useStart.setState({ error: say`There is no project file in ${folder}` });
    return false;
  }
  useTrustQuestion.getState().answer?.("none");
  const answer = await new Promise<Answer>((resolve) =>
    useTrustQuestion.setState({
      facts,
      scope,
      answer: (given) => {
        useTrustQuestion.setState({ facts: null, answer: null });
        resolve(given);
      },
    }),
  );
  if (answer === "none") return false;
  await keep(path, answer === "run", scope);
  if (scope === "current") {
    const project = await commands.projectCurrent().catch(() => null);
    if (project) useProject.setState({ project, settings: project.settings });
  }
  return true;
}

/** Gives the question its answer, as its buttons and keys do. */
export function answerTrust(answer: Answer) {
  useTrustQuestion.getState().answer?.(answer);
}

/** "3, from game.toml": the scenes the project file names. */
function scenesFrom(tx: ReturnType<typeof useTx>, scenes: number, project: string): string {
  return tx`${scenes}, from ${project}`;
}

export function TrustQuestion() {
  const tx = useTx();
  const { facts } = useTrustQuestion();
  const home = useStart((s) => s.home);
  const dialog = useRef<HTMLDivElement>(null);

  // Everything behind the question is inert while it is open, the window's bar included.
  useEffect(() => {
    if (!facts) return;
    const behind = [...document.body.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.contains(dialog.current) && !el.inert,
    );
    for (const el of behind) el.inert = true;
    dialog.current?.focus();
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") answerTrust("none");
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) answerTrust("run");
      else if (e.key === "Enter") answerTrust("read");
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", keys, true);
    return () => {
      window.removeEventListener("keydown", keys, true);
      for (const el of behind) el.inert = false;
    };
  }, [facts]);

  if (!facts) return null;
  const named = facts.scripts.slice(0, NAMED);
  const more = facts.scripts.length - named.length;
  const { name } = facts;
  const folder = tildify(facts.path, home);
  return createPortal(
    <div className={styles.layer}>
      <div className={styles.scrim} />
      <div
        ref={dialog}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={tx`May ${name} run?`}
        tabIndex={-1}
        data-testid="start-trust"
      >
        <div className={styles.head}>
          <b>{tx`Open ${name} and let it run?`}</b>
          <span className={kit.grow} />
          <button
            type="button"
            className={kit.ib}
            title={tx("Close: opens nothing  Esc")}
            aria-label={tx("Close: opens nothing")}
            onClick={() => answerTrust("none")}
          >
            <Icon name="x" />
          </button>
        </div>
        <p>
          {tx(
            "It comes from elsewhere, and its scripts run as it loads and every step while it plays: they can do anything a game can. You are asked once for this folder.",
          )}
        </p>
        <div className={styles.kv}>
          <span>{tx("Folder")}</span>
          <span className={kit.mn}>{folder}</span>
        </div>
        <div className={styles.kv}>
          <span>{tx("Scripts")}</span>
          <span>
            {named.length ? (
              named.map((script, i) => (
                <span key={script}>
                  {i > 0 ? ", " : null}
                  <span className={kit.mn}>{script}</span>
                </span>
              ))
            ) : (
              <span>{tx("none")}</span>
            )}
            {more > 0 ? <> {tx`and ${more} more`}</> : null}
          </span>
        </div>
        <div className={styles.kv}>
          <span>{tx("Scenes")}</span>
          <span>{scenesFrom(tx, facts.scenes, facts.project)}</span>
        </div>
        <div className={styles.foot}>
          <button type="button" className={`${kit.btn} ${kit.quiet}`} onClick={() => answerTrust("read")}>
            {tx("Only read its files")}
            <span className={kit.kbd}>⏎</span>
          </button>
          <span className={kit.grow} />
          <button type="button" className={`${kit.btn} ${kit.forward}`} onClick={() => answerTrust("run")}>
            {tx("Open and run")}
            <span className={kit.kbd}>⌘⏎</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
