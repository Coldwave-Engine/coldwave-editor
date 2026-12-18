/**
 * An agent's ask as the studio's card (agents frame 3): who asks, its words quoted exactly, and
 * the answers as buttons. A question is answered by pressing one of its answers, or in the
 * person's own words in the composer; a permission by the agent's own choices, named for what
 * each does: "Not now", "Allow here" (this conversation only), "Allow once", or the agent's
 * words for an allowance that outlasts the conversation. Drawn only for an ask that fits it:
 * one question with one answer to pick, or a permission ask.
 */
import { useState } from "react";
import type { AgentEntry, AgentPermissionOption, AgentQuestion, AgentTask } from "@/bindings";
import { tx, useTx } from "@/platform/i18n";
import { Icon } from "@/ui";
import type { PermissionEntry } from "../permission";
import { answerQuestion, respond, useAgents } from "../store";
import { providerName, useNow } from "./shared";
import styles from "../Session.module.css";

type QuestionEntry = Extract<AgentEntry, { type: "question" }>;
export type AskEntry = PermissionEntry | QuestionEntry;

/** The one question an ask asks, when it is one with one answer to pick; else null. */
export function singleQuestion(entry: AskEntry): AgentQuestion | null {
  const questions = entry.questions ?? [];
  const only = questions.length === 1 ? questions[0] : undefined;
  return only && !only.multiSelect && only.options.length > 0 ? only : null;
}

/** The card draws this ask: one question with one answer to pick, or a permission with no form. */
export function fitsAskCard(entry: AskEntry): boolean {
  if (entry.chosen !== null) return false;
  if (entry.type === "permission" && entry.form) return false;
  return entry.questions?.length ? singleQuestion(entry) !== null : entry.type === "permission";
}

/** An allowance that lasts for this conversation only, by the agent's own name for it. */
const forHere = (o: AgentPermissionOption) => /for (this |the )?(session|conversation)/i.test(o.name);

/**
 * A permission's buttons, in the frame's order: "Not now" (quiet) on the left, any broader
 * allowance in the agent's own words (quiet), and the narrowest allowance last, filled: "Allow
 * here" when the agent offers this conversation's scope, else "Allow once". The buttons are the
 * agent's own offers, named for what each does.
 */
export function permissionButtons(
  options: readonly AgentPermissionOption[],
): { id: string; label: string; quiet: boolean; ours: boolean }[] {
  const no = options.filter((o) => o.kind === "reject_once");
  const allows = options.filter((o) => o.kind === "allow_once" || o.kind === "allow_always");
  const here = allows.find(forHere);
  const primary = here ?? allows.find((o) => o.kind === "allow_once");
  const named = (o: AgentPermissionOption) => {
    const label = o === here ? "Allow here" : o.kind === "allow_once" ? "Allow once" : null;
    return { label: label ?? o.name, ours: label !== null };
  };
  // One "Not now": an agent that offers two ways to refuse is answered by the first (once
  // "Not now" stood twice, side by side).
  return [
    ...no.slice(0, 1).map((o) => ({ id: o.id, label: "Not now", quiet: true, ours: true })),
    ...allows.filter((o) => o !== primary).map((o) => ({ id: o.id, quiet: true, ...named(o) })),
    ...(primary ? [{ id: primary.id, quiet: false, ...named(primary) }] : []),
  ];
}

/**
 * When this window saw each ask arrive, by `task:type:id`. An ask that was already there when
 * the window first had the conversation's entries has no time: how long it waited is not known.
 */
const arrived = new Map<string, number | null>();
const askKeys = (task: string, entries: readonly AgentEntry[]) =>
  entries.flatMap((e) =>
    (e.type === "permission" || e.type === "question") && e.chosen === null ? [`${task}:${e.type}:${e.id}`] : [],
  );

/** Notes when asks arrive in the conversations the window has; returns the stop. */
export function watchAskTimes(): () => void {
  const known = new Set<string>();
  const note = (all: Map<string, AgentEntry[]>) => {
    for (const [task, entries] of all) {
      const first = !known.has(task);
      known.add(task);
      for (const key of askKeys(task, entries)) if (!arrived.has(key)) arrived.set(key, first ? null : Date.now());
    }
  };
  note(useAgents.getState().entries);
  const off = useAgents.subscribe((s, prev) => {
    if (s.entries !== prev.entries) note(s.entries);
  });
  return () => {
    off();
    arrived.clear();
  };
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function AskCard({ task, entry }: { task: AgentTask; entry: AskEntry }) {
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const since = arrived.get(`${task.id}:${entry.type}:${entry.id}`);
  const now = useNow(1000);
  const [error, setError] = useState<string | null>(null);
  const who = providerName(task.provider);
  const question = singleQuestion(entry);
  const command = entry.type === "permission" ? (entry.command ?? null) : null;
  const send = (sent: Promise<unknown>) => {
    setBusy(true);
    setError(null);
    void sent.catch((e: unknown) => setError(String(e))).finally(() => setBusy(false));
  };
  const answer = (label: string) => {
    if (!question) return;
    const json = JSON.stringify({ [question.answerKey ?? question.question]: [label] });
    send(entry.type === "question" ? answerQuestion(task.id, entry.id, json) : respond(task.id, entry.id, json));
  };
  const buttons = entry.type === "permission" && !question ? permissionButtons(entry.options) : [];
  const here = buttons.some((b) => b.label === "Allow here");
  const ours: Record<string, string> = {
    "Not now": tx("Not now"),
    "Allow here": tx("Allow here"),
    "Allow once": tx("Allow once"),
  };
  return (
    <div className={styles.askCard} role="region" aria-label={question ? tx`${who} asks` : tx`${who} wants to run`}>
      <div className={styles.askHead}>
        <Icon name={question ? "help" : "terminal"} size={14} />
        <b>{question ? tx`${who} asks` : command ? tx`${who} wants to run` : tx`${who} asks to`}</b>
        {since != null && <span className={styles.askWaiting}>{tx`waiting ${clock(now - since)}`}</span>}
      </div>
      {command && <div className={styles.askCommand}>{command}</div>}
      {question ? (
        <div className={styles.askWords}>“{question.question}”</div>
      ) : (
        !command && <div className={styles.askWords}>“{entry.title}”</div>
      )}
      <div className={styles.askAnswers} data-permission={question ? undefined : ""}>
        {here && <small>{tx("Here is this conversation")}</small>}
        {question
          ? question.options.map((o) => (
              <button
                key={o.label}
                type="button"
                className={styles.askButton}
                disabled={busy}
                onClick={() => answer(o.label)}
              >
                {o.label}
              </button>
            ))
          : buttons.map((b) => (
              <button
                key={b.id}
                type="button"
                className={styles.askButton}
                data-quiet={b.quiet ? "" : undefined}
                data-primary={b.quiet ? undefined : ""}
                title={b.ours ? undefined : b.label}
                disabled={busy}
                onClick={() => send(respond(task.id, entry.id as number, b.id))}
              >
                {b.ours ? (ours[b.label] ?? b.label) : b.label}
              </button>
            ))}
      </div>
      {error && <div className={styles.askError}>{error}</div>}
    </div>
  );
}

/**
 * What an answered ask says, as a step of the conversation: what was asked and what the person
 * said. The agent gives no summary of its question, so it is the question as it was (or its
 * short header), and the answer as recorded.
 */
/** The step's room before what it says is cut: the column's 340, less its mark and its outcome ("not run"). */
const STEP_CHARACTERS = 40;

/**
 * What a declined command is called in its step: the file it runs as the command gives it
 * ("../kit/bot.py"), or its first word when it names no file ("git"), never its arguments; the
 * file's name alone ("bot.py") when even that would not leave the answer whole.
 */
export function ranName(command: string): string {
  const words = command.trim().split(/\s+/);
  const file = words.find((w) => !w.startsWith("-") && (w.includes("/") || /\.[A-Za-z0-9]+$/.test(w)));
  const name = file ?? words[0] ?? command;
  const sentence = `Asked to run ${name}. You said: Not now`;
  return sentence.length > STEP_CHARACTERS && file ? (file.split("/").pop() ?? file) : name;
}

export function askStepWords(entry: PermissionEntry): { text: string; allowed: boolean | null } {
  const chosen = entry.chosen ?? "";
  const unanswered = chosen === "Cancelled" || chosen === "Skipped";
  const question = entry.questions?.[0];
  if (question) {
    const header = question.header;
    const text = header
      ? unanswered
        ? tx`Asked about ${header}. Not answered.`
        : tx`Asked about ${header}. You said: ${chosen}`
      : unanswered
        ? tx`Asked: ${question.question} Not answered.`
        : tx`Asked: ${question.question} You said: ${chosen}`;
    return { text, allowed: null };
  }
  const what = entry.command ?? entry.title;
  const option = entry.options.find((o) => o.name === chosen);
  // Declined, the step names what was asked to run by its file, never its arguments, so what
  // the person said is always whole (agents frame 3); the whole command is in its fold.
  const named = ranName(what);
  if (unanswered || !option) return { text: tx`Asked to run ${named}. Not answered.`, allowed: false };
  if (option.kind.startsWith("reject")) return { text: tx`Asked to run ${named}. You said: Not now`, allowed: false };
  if (option.kind === "allow_once") return { text: tx`Allowed once: ${what}`, allowed: true };
  if (forHere(option)) return { text: tx`Allowed here: ${what}`, allowed: true };
  return { text: `${option.name}: ${what}`, allowed: true };
}

/** An answered ask: one line, as a step: its kind's mark, what was asked and said, and the outcome. */
export function AskStep({ entry }: { entry: PermissionEntry }) {
  const tx = useTx();
  const { text, allowed } = askStepWords(entry);
  // What the editor knows of the outcome: a command declined did not run; one allowed was let run.
  const outcome = allowed === false ? tx("not run") : allowed ? tx("allowed") : null;
  const line = (
    <>
      <Icon name={entry.questions?.length ? "help" : "terminal"} size={14} className={styles.askStepMark} />
      <span className={styles.askStepText}>{text}</span>
      {outcome && <span className={styles.askStepOutcome}>{outcome}</span>}
    </>
  );
  // A command's whole line is in the step's fold, and in its title.
  const command = entry.questions?.length ? null : (entry.command ?? null);
  if (!command)
    return (
      <div className={styles.askStep} title={text}>
        {line}
      </div>
    );
  return (
    <details className={styles.askStepFold}>
      <summary className={styles.askStep} title={`${text}\n${command}`}>
        {line}
      </summary>
      <div className={styles.askCommand}>{command}</div>
    </details>
  );
}
