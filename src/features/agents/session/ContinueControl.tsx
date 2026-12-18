/**
 * Carrying a conversation on with another agent, as the person sees it. Where the layout
 * carries conversations between agents and another agent is installed, the agent of an
 * open conversation is a control: pick another agent, read what will be carried over in
 * the conversation's own column, and continue with it in a new session.
 */
import type { AgentTask } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon, showContextMenu, type MenuItem } from "@/ui";
import { useChromeFilter } from "@/workbench/chromeFilter";
import clsx from "clsx";
import { useMemo, useState } from "react";
import styles from "../Session.module.css";
import {
  carried,
  continueLabel,
  continuedFrom,
  continuedIn,
  continueWith,
  offerCarry,
  otherAgents,
  useCarry,
} from "../continueWith";
import { isBusy, providerIcon } from "../model";
import { openTask, useAgents } from "../store";
import { providerName } from "./shared";

/** The agent's name: a control where the conversation can be carried on with another. */
export function AgentFact({ task }: { task: AgentTask }) {
  const tx = useTx();
  const conversation = useChromeFilter((s) => s.filter?.conversation);
  const providers = useAgents((s) => s.providers);
  const others = useMemo(() => otherAgents(task), [task, providers]);
  const name = providerName(task.provider);
  // Where the layout words the conversation the agent is a word in the composer's row, as
  // its model and effort are: no mark, no chevron.
  const plain = !!conversation;
  const fact = (
    <>
      {!plain && <Icon name={providerIcon(task.provider)} size={13} />}
      <span className={styles.factText}>{name}</span>
    </>
  );
  // With no other agent to continue with it is a word, not a menu with nothing in it.
  if (!conversation?.context || !others.some((o) => o.installed)) {
    return (
      <span className={styles.fact} title={name}>
        {fact}
      </span>
    );
  }
  const busy = isBusy(task.status);
  // As in the new-conversation picker: the installed agents, then the page where the rest are set up.
  const items: MenuItem[] = [
    ...others
      .filter((other) => other.installed)
      .map((other) => ({
        label: continueLabel(other.name),
        verbatim: true,
        run: () => offerCarry(task.id, other),
      })),
    { label: "More agents…", run: () => void executeAction("agents.addAgent") },
  ];
  return (
    <button
      type="button"
      className={clsx(styles.fact, styles.agentSwitch)}
      aria-haspopup="menu"
      aria-label={tx("Agent")}
      disabled={busy}
      title={
        busy
          ? tx("The agent is working: continue with another one when it is done")
          : tx("Continue this conversation with another agent")
      }
      onClick={(e) => showContextMenu(e, items)}
    >
      {fact}
      {!plain && <Icon name="chevron-down" size={10} />}
    </button>
  );
}

/**
 * In the conversation's column, above where one writes: what will be carried to the agent
 * just picked (in place of the composer until sent or cancelled); or, for a conversation
 * already carried on, the line that leads to where it goes on; or, for one that was
 * carried here and could not start, the way back.
 */
export function CarryStrip({ task }: { task: AgentTask }) {
  const tx = useTx();
  const next = useCarry((s) => s.offered[task.id]);
  const conversation = useChromeFilter((s) => s.filter?.conversation);
  const tasks = useAgents((s) => s.tasks);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!conversation?.context) return null;
  if (!next) {
    const onward = continuedIn(task.id);
    const on = onward ? tasks.get(onward) : undefined;
    const back = continuedFrom(task.id);
    const from = back ? tasks.get(back) : undefined;
    return (
      <>
        {on && (
          <button type="button" className={styles.carried} data-carried="on" onClick={() => openTask(on.id)}>
            <span>{tx("Continued with {name}").replace("{name}", providerName(on.provider))}</span>
          </button>
        )}
        {/* It was carried here and the agent could not start (not signed in): the way back. */}
        {from && task.status === "failed" && (
          <button type="button" className={styles.carried} data-carried="back" onClick={() => openTask(from.id)}>
            <span>{tx("Back to {name}").replace("{name}", providerName(from.provider))}</span>
          </button>
        )}
      </>
    );
  }
  const carry = carried(task);
  const note = conversation.carryNote?.();
  const close = () => {
    setProblem(null);
    offerCarry(task.id, undefined);
  };
  const go = () => {
    setSending(true);
    setProblem(null);
    void continueWith(task, next.id, carry.text)
      .then(close)
      .catch((error: unknown) => setProblem(String(error)))
      .finally(() => setSending(false));
  };
  return (
    <section className={styles.carry} aria-label={continueLabel(next.name)} data-carry="">
      <div className={styles.carryTitle}>{continueLabel(next.name)}</div>
      <p className={styles.carryNote}>
        {tx("A new conversation starts with {name}; this one stays as it is.").replace("{name}", next.name)}
      </p>
      {note && <p className={styles.carryNote}>{note}</p>}
      <details className={styles.carryText}>
        <summary>
          {tx(
            carry.answer
              ? carry.requests === 1
                ? "Carries 1 request and the last answer"
                : "Carries {count} requests and the last answer"
              : carry.requests === 1
                ? "Carries 1 request"
                : "Carries {count} requests",
          ).replace("{count}", String(carry.requests))}
        </summary>
        <pre>{carry.text}</pre>
      </details>
      {problem && (
        <p className={styles.carryProblem} role="alert">
          {problem}
        </p>
      )}
      <div className={styles.carryActions}>
        <button type="button" className={styles.carryCancel} onClick={close}>
          {tx("Cancel")}
        </button>
        <button type="button" className={styles.carryGo} disabled={sending} onClick={go}>
          {tx("Continue")}
        </button>
      </div>
    </section>
  );
}

/** Whether the composer of `task` gives its place to what will be carried. */
export const useCarryOffered = (task: string) => useCarry((s) => !!s.offered[task]);
