/**
 * "While you were away" on the landing, under the session it is about (awayModel.ts): one calm line
 * for each agent's conversation that moved on the game since the person last looked, what waits
 * for them first; then the engine's records since (verdicts, landings, the test failing), each
 * opening the game at its step. A line opens the game with that conversation; each can be dismissed, or all
 * marked seen. With nothing new the section is not drawn.
 */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { loadEntries, openTask, useAgents } from "@/features/agents/store";
import { executeAction } from "@/platform/actions";
import { gameNotes } from "@/platform/gameNotes";
import { useTx } from "@/platform/i18n";
import { Icon, type IconName } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import {
  awayItems,
  dismiss,
  dismissedOf,
  markSeen,
  recordItems,
  seenAt,
  type AwayItem,
  type AwayKind,
  type RecordItem,
} from "./awayModel";
import { useAgentName } from "./SessionAgents";
import { useLandingAgents } from "./gameAgents";
import looks from "./StartLooks.module.css";

/** How many lines the section draws now, for the landing's room (room.ts): 0, not drawn. */
export const useAwayLines = create<{ lines: number }>(() => ({ lines: 0 }));

/** The section's height for `lines` lines: its head, its rows, the gap under it. */
export const awayHeight = (lines: number) => (lines ? 24 + 6 + lines * 28 + 24 : 0);

/** An agent's colour, as Party gives them: in the order the agents first appear. */
const TONES = ["blu", "ag2", "ag3"] as const;

const MARK: Record<AwayKind, { icon: IconName; tone?: "warn" | "bad" | "ok" }> = {
  needsYou: { icon: "why", tone: "warn" },
  failed: { icon: "fail", tone: "bad" },
  stopped: { icon: "stop", tone: "warn" },
  done: { icon: "okc", tone: "ok" },
  working: { icon: "work" },
};

/** The items for the game in `folder`, left at `left` (ms): read again as the conversations move. */
export function useAway(
  folder: string,
  left: number | null,
): {
  items: AwayItem[];
  records: RecordItem[];
  seen: () => void;
  drop: (key: string) => void;
} {
  const { tasks, entries } = useLandingAgents();
  // A conversation of the agents' store is read in it; one the host answered for comes with its entries.
  const own = useAgents((s) => s.tasks);
  const [version, setVersion] = useState(0);
  const since = Math.max(left ?? 0, seenAt(folder));
  const dismissed = dismissedOf(folder);
  const items = awayItems(tasks.values(), entries, folder, since, dismissed);
  // The engine's records of the game: as its window kept them (will answer them too).
  const records = recordItems(gameNotes(folder), since, dismissed);
  // What a conversation did is in its entries: read the ones not read yet, once.
  const unread = items
    .filter((i) => own.has(i.task) && !entries.has(i.task))
    .map((i) => i.task)
    .join("\n");
  useEffect(() => {
    for (const task of unread.split("\n").filter(Boolean)) void loadEntries(task).catch(() => {});
  }, [unread]);
  void version;
  return {
    items,
    records,
    seen: () => {
      markSeen(folder);
      setVersion((v) => v + 1);
    },
    drop: (key) => {
      dismiss(folder, key);
      setVersion((v) => v + 1);
    },
  };
}

/** "3 min", "45 s": how long a turn took. */
function took(tx: ReturnType<typeof useTx>, seconds: number): string {
  if (seconds < 60) return tx`${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return tx`${minutes} min`;
}

/** "18k tokens": what its context holds. */
const tokensOf = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`);

export function WhileAway({
  folder,
  left,
  open,
  openAt,
}: {
  folder: string;
  /** When the person left the game (the kept moment's time). */
  left: number | null;
  /** Opens the game; the conversation opens after it. */
  open: () => Promise<unknown>;
  /** Opens the game at a step of its session (a record's), or where it was left. */
  openAt: (step: number | null) => Promise<unknown>;
}) {
  const tx = useTx();
  const { items, records, seen, drop } = useAway(folder, left);
  const name = useAgentName();
  const lines = items.length + records.length;
  useEffect(() => {
    useAwayLines.setState({ lines });
    return () => useAwayLines.setState({ lines: 0 });
  }, [lines]);
  if (!items.length && !records.length) return null;
  const order = [...new Set(items.map((i) => i.provider))];
  // The colour the game's window gave the agent's hand (kept with the game), else by order.
  const holds = gameNotes(folder)?.holds ?? [];
  const toneOf = (provider: string, who: string) => {
    const same = (a: string, b: string) =>
      a.toLowerCase().startsWith(b.toLowerCase()) || b.toLowerCase().startsWith(a.toLowerCase());
    return holds.find((h) => same(h.who, who))?.tone ?? TONES[Math.max(0, order.indexOf(provider)) % TONES.length];
  };
  const recordWords = (r: RecordItem["record"]) => {
    const step = r.step;
    if (r.kind === "landed") return { icon: "okc" as IconName, tone: "ok" as const, word: tx("landed") };
    if (r.kind === "failingSince")
      return {
        icon: "fail" as IconName,
        tone: "bad" as const,
        word: step !== null ? tx`the test fails since, at step ${step}` : tx("the test fails since"),
      };
    if (r.kind === "rebaseline")
      return { icon: "why" as IconName, tone: "warn" as const, word: tx("a re-baseline waits for you") };
    if (r.kind === "trade")
      return { icon: "why" as IconName, tone: "warn" as const, word: tx("a trade waits for your yes") };
    if (r.verdict === "proved") return { icon: "okc" as IconName, tone: "ok" as const, word: tx("proved by its test") };
    if (r.verdict === "held") return { icon: "why" as IconName, tone: "warn" as const, word: tx("held") };
    return { icon: "fail" as IconName, tone: "bad" as const, word: tx("rejected by its test") };
  };
  const words: Record<AwayItem["kind"], string> = {
    needsYou: tx("needs you"),
    failed: tx("stopped on an error"),
    stopped: tx("stopped at its limit"),
    done: tx("finished"),
    working: tx("is working"),
  };
  return (
    <section className={looks.away} aria-label={tx("While you were away")} data-testid="start-away">
      <div className={looks.awayHead}>
        <b>{tx("While you were away")}</b>
        <span className={kit.grow} />
        <button type="button" className={looks.awayLink} onClick={seen} data-testid="start-away-seen">
          {tx("Mark all seen")}
        </button>
      </div>
      <ul className={looks.awayList}>
        {items.map((item) => {
          const mark = MARK[item.kind];
          const who = name(item.provider);
          const facts = [
            item.changed.length
              ? item.changed.slice(0, 2).join(", ") + (item.changed.length > 2 ? ` +${item.changed.length - 2}` : "")
              : null,
            item.seconds !== null ? took(tx, item.seconds) : null,
            item.tokens !== null ? tx`${tokensOf(item.tokens)} tokens` : null,
            item.cost,
          ].filter(Boolean);
          return (
            <li key={item.key} className={looks.awayItem} data-kind={item.kind} data-testid="start-away-item">
              <button
                type="button"
                className={looks.awayGo}
                title={tx`Open the game at ${who}'s conversation`}
                onClick={() => {
                  void open().then(() => openTask(item.task));
                }}
              >
                <span className={looks.awayWho} data-tone={toneOf(item.provider, who)}>
                  {who}
                </span>
                <span className={looks.awayState} data-tone={mark.tone}>
                  <Icon name={mark.icon} small />
                  {words[item.kind]}
                </span>
                {item.says ? <span className={looks.awaySays}>{item.says}</span> : null}
                {item.asked ? <span className={looks.awayAsked}>{item.asked}</span> : null}
                {facts.length ? <span className={`${kit.mn} ${looks.awayFacts}`}>{facts.join(" · ")}</span> : null}
              </button>
              <button
                type="button"
                className={kit.ib}
                aria-label={tx("Dismiss")}
                title={tx("Dismiss")}
                onClick={() => drop(item.key)}
              >
                <Icon name="x" small />
              </button>
            </li>
          );
        })}
        {records.map(({ key, record }) => {
          const said = recordWords(record);
          const who = record.who ?? "";
          const step = record.step;
          return (
            <li key={key} className={looks.awayItem} data-kind={record.kind} data-testid="start-away-record">
              <button
                type="button"
                className={looks.awayGo}
                title={step !== null ? tx`Open the game at step ${step}` : tx("Open the game")}
                onClick={() => void openAt(step)}
              >
                {who ? (
                  <span className={looks.awayWho} data-tone={toneOf(who, who)}>
                    {who}
                  </span>
                ) : null}
                <span className={looks.awayState} data-tone={said.tone}>
                  <Icon name={said.icon} small />
                  {said.word}
                </span>
                {record.says ? <span className={looks.awayAsked}>{record.says}</span> : null}
                {record.file || record.copy ? (
                  <span className={`${kit.mn} ${looks.awayFacts}`}>
                    {[record.file, record.copy].filter(Boolean).join(" · ")}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className={kit.ib}
                aria-label={tx("Dismiss")}
                title={tx("Dismiss")}
                onClick={() => drop(key)}
              >
                <Icon name="x" small />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Opens the game in `folder` from the landing, as its card does: where it was left, or at `step`. */
export function openGameFor(path: string, name: string, step: number | null = null): Promise<unknown> {
  return executeAction("start.openRecent", { path, name, ...(step ? { step } : { left: true }) });
}
