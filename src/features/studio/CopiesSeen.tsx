/**
 * Agents frame 6 over the stage, where agents each play their own copy of the game: the switch
 * "One game | Each one's copy", and in One game the pill that says what the picture is (your
 * game as landed, and how many agents play their own copy). Each one's copy fills the stage
 * under the switch's row with a place a copy, its whole game drawn by the engine as it stands
 * (`copy.list`, and `frame.capture` sent to the copy, r198), fitted inside on the stage's ground:
 * up to four side by side, more in rows (columnsFor), twelve at most, the last saying how many
 * more. A parked copy is said, not woken. The picture's tools act on your game, which is not
 * shown then: they are put away until One game.
 */
import { useEffect, useMemo, useState } from "react";
import { openTask } from "@/features/agents/store";
import { usePresence } from "./PartyPresence";
import { looksOf } from "./partyLook";
import { agoWords, seenChange } from "./seenChanges";
import { create } from "zustand";
import type { EngineCopy } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { readCopies, useCopies } from "./copies";
import { useCurrentTwoHands } from "./twoHands";
import { useParty } from "./party";
import { columnsFor, MOST_SHOWN } from "./partyLines";
import styles from "./CopiesSeen.module.css";

/** How often the copies and their pictures are asked again while each one's copy shows. */
const POLL_MS = 1000;

export const useCopiesSeen = create<{ each: boolean; frames: Record<string, { png: string; step: number }> }>(() => ({
  each: false,
  frames: {},
}));

const live = (copies: readonly EngineCopy[] | null) => (copies ?? []).filter((c) => c.state !== "parked");

/** Whether each one's copy is what the stage shows: chosen, and there is a copy to show. */
export function useEachShown(): boolean {
  // Both asked every time: a hook is never skipped.
  const each = useCopiesSeen((s) => s.each);
  const any = useCopies((s) => (s.copies ?? []).length > 0);
  return each && any;
}

/** Asks the engine for each live copy's picture. */
async function drawCopies(): Promise<void> {
  await readCopies();
  const frames: Record<string, { png: string; step: number }> = {};
  for (const copy of live(useCopies.getState().copies)) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one engine request at a time, in order, on the game's one session
      const frame = await call(commands.engineCopyFrame(copy.copy));
      frames[copy.copy] = { png: frame.png, step: frame.step };
    } catch {
      // Not drawn: its column says so.
    }
  }
  if (useCopiesSeen.getState().each) useCopiesSeen.setState({ frames });
}

export function CopiesSeen() {
  const tx = useTx();
  const copies = useCopies((s) => s.copies);
  const each = useCopiesSeen((s) => s.each);
  const frames = useCopiesSeen((s) => s.frames);
  const hands = useParty((s) => s.hands);
  const together = useCurrentTwoHands();
  const older = useCopies((s) => s.error === "older");
  // Alive: each copy in its hand's colour, breathing while its agent works, ringed while it
  // waits for you, and when its last change came in (partyLook.ts, seenChanges.ts).
  const { rows, tone } = usePresence();
  const looks = useMemo(() => looksOf(rows, tone), [rows, tone]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!each) return;
    const timer = setInterval(() => setNow(Date.now()), POLL_MS);
    return () => clearInterval(timer);
  }, [each]);
  // The copies are asked for here too, so the switch is there whatever the left column shows;
  // an engine from before copies is asked no more.
  useEffect(() => {
    if (older) return;
    void readCopies();
    const timer = setInterval(() => void readCopies(), POLL_MS * 2);
    return () => clearInterval(timer);
  }, [older]);
  useEffect(() => {
    if (!each) return;
    void drawCopies();
    const timer = setInterval(() => void drawCopies(), POLL_MS);
    return () => clearInterval(timer);
  }, [each]);
  const all = copies ?? [];
  if (all.length === 0) return null;
  const agents = new Set(all.map((c) => c.who ?? c.copy)).size;
  // Past twelve, the last place says how many more there are; Party lists every one.
  const shown = all.length > MOST_SHOWN ? all.slice(0, MOST_SHOWN - 1) : all;
  const more = all.length - shown.length;
  const nameOf = (copy: EngineCopy) =>
    (copy.hand != null && hands?.find((h) => h.hand === copy.hand)?.who) || copy.who || copy.copy;
  const pick = (on: boolean) => useCopiesSeen.setState(on ? { each: true } : { each: false, frames: {} });
  // While two hands fail together the tag says which game the test played (agents frame 8), and
  // plainly that the picture under it is not that game: a test keeps no picture.
  const parting = together?.together?.passes === false ? together : null;
  const partingStep = parting?.together?.differs?.step;
  const [first, second] = (parting?.copies ?? []).map(({ who, copy }) => (who ? tx`${who}'s ${copy}` : copy));
  return (
    <>
      <div className={styles.switch} role="radiogroup" aria-label={tx("What the picture shows")}>
        <button type="button" role="radio" aria-checked={!each} onClick={() => pick(false)}>
          {tx("One game")}
        </button>
        <button type="button" role="radio" aria-checked={each} onClick={() => pick(true)}>
          {tx("Each one's copy")}
        </button>
      </div>
      {each ? (
        <div
          className={styles.columns}
          role="list"
          aria-label={tx("Each one's copy")}
          data-testid="copies-seen"
          style={{ gridTemplateColumns: `repeat(${columnsFor(Math.min(all.length, MOST_SHOWN))}, minmax(0, 1fr))` }}
        >
          {shown.map((copy) => {
            const drawn = frames[copy.copy];
            const who = nameOf(copy);
            const step = drawn?.step ?? copy.step ?? 0;
            const look = copy.hand != null ? looks.get(copy.hand) : undefined;
            const ago = agoWords(seenChange(`copy:${copy.copy}`, copy.last_change?.n, now), now, tx);
            const said =
              copy.state === "parked"
                ? tx("parked")
                : [tx`its copy · step ${step}`, look?.state === "needsYou" ? tx("needs you") : ago]
                    .filter(Boolean)
                    .join(" · ");
            return (
              <div
                key={copy.copy}
                className={styles.column}
                role="listitem"
                data-copy-seen={copy.copy}
                data-tone={look?.tone ?? undefined}
                data-state={look?.state}
              >
                <button
                  type="button"
                  className={styles.tag}
                  title={look?.task ? tx`Open ${who}'s conversation` : undefined}
                  disabled={!look?.task}
                  onClick={() => look?.task && openTask(look.task)}
                >
                  <b>{who}</b> {said}
                </button>
                {drawn && <img src={`data:image/png;base64,${drawn.png}`} alt={tx`${who}'s copy of the game`} />}
              </div>
            );
          })}
          {more > 0 && (
            <div className={styles.more} role="listitem" data-testid="copies-more">
              {tx`and ${more} more, each in Party`}
            </div>
          )}
        </div>
      ) : parting ? (
        <div className={styles.pill} data-testid="copies-pill" data-together="">
          <b>{tx("Together")}</b>{" "}
          {partingStep == null
            ? tx`what has landed + ${first} + ${second}`
            : tx`what has landed + ${first} + ${second} · step ${partingStep}`}
          {" · "}
          {tx("the picture is your game as landed")}
        </div>
      ) : (
        <div className={styles.pill} data-testid="copies-pill">
          <b>{tx("Your game")}</b>{" "}
          {agents === 1
            ? tx("as landed · 1 agent plays its own copy")
            : tx`as landed · ${agents} agents each play their own copy`}
        </div>
      )}
    </>
  );
}
