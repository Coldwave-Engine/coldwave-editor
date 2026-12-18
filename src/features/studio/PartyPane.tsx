/**
 * What Party knows of the editor's conversations, and the right pane's card of the agent picked
 * in Party (the left column, agents frame 6): what is known of that hand, and its conversation.
 */
import { useMemo, useState } from "react";
import { providerName } from "@/features/agents/session/shared";
import { requestTitle } from "@/features/agents/session/RequestFolds";
import { openTask, useAgents } from "@/features/agents/store";
import { useEngineSettings } from "@/platform/engineSettings";
import { useTx } from "@/platform/i18n";
import { conversationNames, modelOf, taskHarness, taskRunsOn } from "./agentWho";
import { useStudioLayout } from "./layout";
import { partyRows, useParty, type ConversationFacts, type PartyRow } from "./party";
import { PartyPeek } from "./PartyPeek";
import { COLUMN_STATE_WORDS } from "./partyLines";
import styles from "./Column.module.css";

/** What the editor knows of its own conversations. */
export function useConversations(): ConversationFacts[] {
  const tasks = useAgents((s) => s.tasks);
  const entries = useAgents((s) => s.entries);
  useAgents((s) => s.providers);
  const { agentName } = useEngineSettings();
  return useMemo(() => {
    const names = conversationNames(tasks.values(), agentName);
    return [...tasks.values()].map((task) => {
      const said = entries.get(task.id) ?? [];
      const asked = said.findLast((e) => e.type === "user");
      return {
        task,
        name: names.get(task.id) ?? agentName,
        runs: taskRunsOn(task),
        runsShort: modelOf(task) === null ? taskHarness(task) : taskRunsOn(task),
        harness: providerName(task.provider),
        asked: asked?.type === "user" ? requestTitle(asked.text) : task.title || null,
        sentMs: asked?.type === "user" ? (asked.sentMs ?? null) : null,
        doneMs: asked?.type === "user" ? (asked.doneMs ?? null) : null,
        tokens: task.usage?.used ?? null,
      };
    });
  }, [tasks, entries, agentName]);
}

/**
 * The right pane's card of the agent picked in Party (left column): its name and state, what it
 * was asked, the game where it is, and what is known of it, with its conversation a press away.
 */
export function PartyAgentCard({ rowKey }: { rowKey: string }) {
  const tx = useTx();
  const hands = useParty((s) => s.hands);
  const layout = useStudioLayout((s) => s.layout);
  const conversations = useConversations();
  const [now] = useState(() => Date.now());
  const where = layout === "code" ? tx("in Code") : tx("in the game");
  const row = partyRows(hands ?? [], conversations, where, now).find((r) => r.key === rowKey);
  if (!row) return null;
  const hand = (row.hand !== null && hands?.find((h) => h.hand === row.hand)) || null;
  const minutes = row.minutes;
  const spent = minutes === null ? null : tx`${minutes} min`;
  const who = row.who;
  return (
    <div className={styles.context} role="region" aria-label={tx`${who}, picked in Party`}>
      <div className={styles.partyCardHead}>
        <b>
          {row.who}
          {row.runs && <span className={styles.tabPicked}> · {row.runs}</span>}
        </b>
        <span className={styles.partyState} data-state={row.state}>
          {tx(COLUMN_STATE_WORDS[row.state])}
        </span>
      </div>
      {row.asked && <p className={styles.partyCardAsked}>{row.asked}</p>}
      <div className={styles.partyPeek}>
        {hand && hand.kind === "agent" && <PartyPeek hand={hand} />}
        <PartyCard row={row} spent={spent} />
      </div>
    </div>
  );
}

function PartyCard({ row, spent }: { row: PartyRow; spent: string | null }) {
  const tx = useTx();
  const who = row.who;
  const proof =
    row.proof === null
      ? null
      : row.proof.kind === "notRun"
        ? { text: tx("not run since its last change"), state: "quiet" }
        : row.proof.matches === false
          ? { text: tx("seen: the run differs"), state: "failed" }
          : row.proof.matches === null
            ? { text: tx("seen: played, nothing to compare"), state: "working" }
            : { text: tx("seen"), state: "working" };
  const toStep = row.proof?.kind === "seen" ? row.proof.toStep : null;
  return (
    <dl className={styles.partyCard} aria-label={tx`What is known of ${who}`}>
      {row.last && (
        <>
          <dt>{tx("Last wrote")}</dt>
          <dd className={styles.partyMono}>{row.last}</dd>
        </>
      )}
      {proof && (
        <>
          <dt>{tx("Proof")}</dt>
          <dd data-state={proof.state}>
            {proof.text}
            {toStep !== null && <span className={styles.partyProofAt}>{tx` · step ${toStep}`}</span>}
          </dd>
        </>
      )}
      {spent && (
        <>
          <dt>{tx("Spent")}</dt>
          <dd className={styles.partyMono}>{spent}</dd>
        </>
      )}
      {row.task && (
        <button type="button" className={styles.partyOpen} onClick={() => openTask(row.task!)}>
          {tx("Open its conversation")}
        </button>
      )}
    </dl>
  );
}
