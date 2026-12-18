/**
 * Party as the left column's tab (agents frame 6): everyone on this game, People then Agents,
 * each group with its count; a row is a name with its state in a word, what it was asked (a
 * person: what they last changed), and a mono line of where it last wrote, what its conversation
 * holds and how long it has worked. Pressing a row picks it: an agent's card is the right pane's
 * then, and its conversation opens. Under them, each agent's copy and the line.
 * The foot says what today's conversations spent, and brings in an agent.
 */
import { useEffect, useMemo, useState } from "react";
import { openHome, openTask } from "@/features/agents/store";
import { useTx } from "@/platform/i18n";
import { readCopies, useCopies } from "./copies";
import { CopiesGroup } from "./CopiesGroup";
import { useStudioLayout } from "./layout";
import { partyRows, readHands, useParty, type Hand, type PartyRow } from "./party";
import { useConversations } from "./PartyPane";
import {
  COLUMN_STATE_WORDS,
  landedOf,
  lengthWords,
  partyGroups,
  thirdLine,
  todayOf,
  tokenWords,
  usePartyCount,
} from "./partyLines";
import styles from "./PartyColumn.module.css";

/** How often the engine is asked who is in the game while the column shows Party. */
const POLL_MS = 1000;

/** Everyone on the game as the column lists them, and the count its head says. */
export function usePartyColumn(): { rows: PartyRow[]; hands: Hand[] } {
  const hands = useParty((s) => s.hands);
  const conversations = useConversations();
  const code = useStudioLayout((s) => s.layout === "code");
  const tx = useTx();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    void readHands();
    void readCopies();
    const timer = setInterval(() => {
      void readHands();
      void readCopies();
      setNow(Date.now());
    }, POLL_MS);
    return () => clearInterval(timer);
  }, []);
  const where = code ? tx("in Code") : tx("in Game mode");
  const rows = useMemo(() => partyRows(hands ?? [], conversations, where, now), [hands, conversations, where, now]);
  // The head counts what the list shows.
  useEffect(() => {
    usePartyCount.setState({ count: rows.length });
  }, [rows.length]);
  useEffect(() => () => usePartyCount.setState({ count: null }), []);
  return { rows, hands: hands ?? [] };
}

type Tx = ReturnType<typeof useTx>;
type Line = NonNullable<ReturnType<typeof landedOf>>;

/** "9 · sent back 2 · held 1", as the frame's foot. */
function landedWords(tx: Tx, line: Line): string {
  const { landed, sentBack, held } = line;
  return tx`${landed} · sent back ${sentBack} · held ${held}`;
}

/** "7 of 9": of the changes that stand, those that landed the first time their copy asked. */
function firstWords(tx: Tx, line: Line): string {
  const { firstTime, landed } = line;
  return tx`${firstTime} of ${landed}`;
}

export function PartyColumn() {
  const tx = useTx();
  const { rows, hands } = usePartyColumn();
  const error = useParty((s) => s.error);
  const code = useStudioLayout((s) => s.layout === "code");
  const where = code ? tx("in Code") : tx("in Game mode");
  const picked = useParty((s) => s.picked);
  const setPicked = (key: string) => useParty.setState({ picked: key });
  const { people, agents } = partyGroups(rows);
  const today = todayOf(rows);
  const line = landedOf(useCopies((s) => s.log));
  const group = (name: string, list: PartyRow[]) => (
    <div role="group" aria-label={tx(name)}>
      <p className={styles.groupHead}>
        <span>{tx(name)}</span>
        <span className={styles.groupCount}>{list.length}</span>
      </p>
      {list.map((row) => {
        const hand = hands.find((h) => h.hand === row.hand) ?? null;
        const third = thirdLine(row, hand, where);
        // An agent's second line is what it was asked here; a person's, what they last changed.
        const said = row.kind === "person" ? row.last : row.asked;
        return (
          <div
            key={row.key}
            className={styles.row}
            role="option"
            aria-selected={picked === row.key}
            tabIndex={0}
            data-party-row={row.key}
            onClick={() => {
              setPicked(row.key);
              if (row.task) openTask(row.task);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              setPicked(row.key);
              if (row.task) openTask(row.task);
            }}
          >
            <span className={styles.top}>
              <b className={styles.who} title={row.runs ? `${row.who} · ${row.runs}` : undefined}>
                {row.who}
                {row.runsShort && <span className={styles.runs}> · {row.runsShort}</span>}
              </b>
              <span className={styles.state} data-state={row.state}>
                {tx(COLUMN_STATE_WORDS[row.state])}
              </span>
            </span>
            <span className={styles.said} data-quiet={said ? undefined : ""}>
              {said ?? (row.kind === "agent" ? tx("not in a conversation here") : "")}
            </span>
            <span className={styles.third}>{third}</span>
          </div>
        );
      })}
    </div>
  );
  const tokens = today ? tokenWords(today.tokens) : "";
  const length = today ? lengthWords(today.minutes) : "";
  return (
    <div className={styles.party}>
      <div className={styles.list} role="listbox" aria-label={tx("Everyone on this game")}>
        {hands.length === 0 && error && (
          <p className={styles.note}>{tx("This engine does not say who is in the game.")}</p>
        )}
        {group("People", people)}
        {group("Agents", agents)}
        {/* Each agent's own copy and the line, as the engine (r198) answers copy.list and copy.landed. */}
        <CopiesGroup />
      </div>
      <div className={styles.foot} role="group" aria-label={tx("Today, on this game")}>
        <dl className={styles.facts}>
          <dt>{tx("Today")}</dt>
          <dd data-testid="party-today">{today ? tx`${tokens} tokens · ${length}` : tx("nothing yet")}</dd>
          {/* From the engine's line (copy.landed): what landed and stands, sent back, held. */}
          {line && (
            <>
              <dt>{tx("Landed")}</dt>
              <dd data-testid="party-landed">{landedWords(tx, line)}</dd>
              <dt>{tx("First time")}</dt>
              <dd data-testid="party-first">{firstWords(tx, line)}</dd>
            </>
          )}
        </dl>
        <button type="button" className={styles.bring} onClick={() => openHome()}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
          {tx("Bring in an agent")}
        </button>
      </div>
    </div>
  );
}
