/**
 * Party in the title bar: who is in the party, each a chip in their colour with the first
 * letter of their name; working, a slow breath; waiting for you, an amber ring. Press an
 * agent's chip to follow it (the picture goes where its hand is, its lane is marked), again or
 * Esc to stop; a conversation not in the game opens instead. While one is followed the bar says
 * so beside the chips. Quiet: the chips are small, and nothing moves for reduced motion.
 */
import { useEffect, useMemo, useState } from "react";
import { openTask } from "@/features/agents/store";
import { useTx } from "@/platform/i18n";
import { followHand, tones, useHandWrites } from "./hands";
import { partyRows, readHands, showParty, useParty, type PartyRow } from "./party";
import { useConversations } from "./PartyPane";
import { COLUMN_STATE_WORDS } from "./partyLines";
import styles from "./PartyPresence.module.css";

/** How often the engine is asked who is in the game while there is a party to show. */
const POLL_MS = 2000;
/** Chips shown before the rest are counted. */
const SHOWN = 5;

/** The party's rows as the title bar shows them: those at work and waiting first. */
export function usePresence(): { rows: PartyRow[]; tone: Map<number, string> } {
  const hands = useParty((s) => s.hands);
  const conversations = useConversations();
  const [now, setNow] = useState(() => Date.now());
  const some = (hands?.length ?? 0) > 0 || conversations.length > 0;
  useEffect(() => {
    if (!some) return;
    const timer = setInterval(() => {
      void readHands();
      setNow(Date.now());
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [some]);
  return useMemo(
    () => ({
      rows: partyRows(hands ?? [], conversations, "", now).filter((r) => r.kind === "agent" || r.state !== "here"),
      tone: tones(hands ?? []),
    }),
    [hands, conversations, now],
  );
}

export function PartyPresence() {
  const tx = useTx();
  const { rows, tone } = usePresence();
  const follow = useHandWrites((s) => s.follow);
  const followed = rows.find((r) => r.hand !== null && r.hand === follow);
  // Esc stops following, unless something else takes it (a field, a menu).
  useEffect(() => {
    if (follow === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const at = e.target as HTMLElement | null;
      if (at?.closest("input, textarea, [contenteditable='true'], [role='menu'], [role='dialog']")) return;
      followHand(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [follow]);
  if (rows.length === 0) return null;
  const shown = rows.slice(0, SHOWN);
  const letters = shown.map((r) => initial(r.who));
  const more = rows.length - shown.length;
  return (
    <div className={styles.party} role="group" aria-label={tx("Party")}>
      {followed && (
        <span className={styles.following} data-testid="party-following">
          {tx`Following ${followed.who}`}
          <kbd>{tx("Esc")}</kbd>
        </span>
      )}
      {shown.map((row, i) => {
        const following = row.hand !== null && row.hand === follow;
        const state = tx(COLUMN_STATE_WORDS[row.state] ?? row.state);
        const doing = row.asked ? ` · ${row.asked}` : "";
        return (
          <button
            key={row.key}
            type="button"
            className={styles.chip}
            data-tone={row.hand !== null ? (tone.get(row.hand) ?? undefined) : undefined}
            data-kind={row.kind}
            data-state={row.state}
            aria-pressed={row.hand !== null ? following : undefined}
            aria-label={
              row.hand !== null
                ? following
                  ? tx`Stop following ${row.who}`
                  : tx`Follow ${row.who}`
                : tx`Open ${row.who}'s conversation`
            }
            title={`${row.who} · ${state}${doing}`}
            onClick={() => {
              if (row.hand !== null) followHand(row.hand);
              else if (row.task) openTask(row.task);
            }}
          >
            {letters.filter((l) => l === letters[i]).length > 1 ? initial(row.who, 2) : letters[i]}
          </button>
        );
      })}
      {more > 0 && (
        <button type="button" className={styles.more} title={tx("Everyone in the party")} onClick={() => showParty()}>
          {tx`+${more}`}
        </button>
      )}
    </div>
  );
}

/**
 * The chip's letter: the name's first, and a number it ends with ("Claude 2" is C2); two
 * letters where two names begin alike ("Cl", "Co").
 */
export function initial(who: string, letters = 1): string {
  const name = who.trim();
  const first = name.charAt(0).toUpperCase() + (letters > 1 ? name.slice(1, letters).toLowerCase() : "");
  const n = /\s(\d+)$/.exec(who.trim())?.[1];
  return n ? `${first}${n}` : first;
}
