/**
 * Party's Copies group and the line. A copy is one agent's own copy of the game: its hand's
 * name, what it is about, where its game stands, what it changed with line counts, what it
 * said it changes, its last test, how many landings it is behind, and whether it is busy; with
 * Test, Land, Rebase (when behind, or when a landing was held or refused), Send back (your words
 * to its hand, nothing landed: sendBack.ts) and Drop. Each answer
 * is said on the row pressed: one small state word and one short line in the product's words
 * (copyWords.ts), the engine's sentence behind Why. The line, the engine's landing log, is the
 * dock's Landing tab (LandingPanel.tsx), which reads its answers with Explained and Answer.
 */
import { tones } from "./hands";
import { agoWords, seenChange } from "./seenChanges";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EngineCopy } from "@/bindings";
import { providerName } from "@/features/agents/session/shared";
import { openTask, useAgents } from "@/features/agents/store";
import { useTx } from "@/platform/i18n";
import { Menu, type MenuItem } from "@/ui";
import { copyState, dropCopy, giveCopy, landCopy, parkCopy, rebaseCopy, testCopy, useCopies, wakeCopy } from "./copies";
import { copyTestWords, type Said } from "./copyWords";
import { useParty } from "./party";
import { SendBackForm } from "./SendBack";
import { executeAction } from "@/platform/actions";
import styles from "./Copies.module.css";

/**
 * The name a copy's hand goes by, and its conversation: its conversation's agent where it is one
 * of the editor's (by the hand's tag, the conversation's id), else the engine's name for it.
 */
function useHand(copy: EngineCopy): { name: string; task: string | null; tone: string | null; working: boolean } {
  const tag = useParty((s) => s.hands?.find((h) => h.hand === copy.hand)?.tag ?? null);
  const tone = useParty((s) =>
    copy.hand === null || copy.hand === undefined ? null : (tones(s.hands ?? []).get(copy.hand) ?? null),
  );
  const task = useAgents((s) => s.tasks.get(tag ?? copy.who ?? ""));
  const working = task?.status === "running" || task?.status === "starting";
  return task
    ? { name: providerName(task.provider), task: task.id, tone, working }
    : { name: copy.who ?? copy.copy, task: null, tone, working: false };
}

/** A clock for "changed 4 s ago", once a second while shown. */
function useNowEverySecond(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function CopiesGroup() {
  const tx = useTx();
  const copies = useCopies((s) => s.copies);
  const error = useCopies((s) => s.error);
  const log = useCopies((s) => s.log);
  // An engine from before copies has none to show, and a game with no copy and no landing
  // has nothing to say of them: Party is as it was.
  if (error === "older" || (!error && !copies?.length && log.length === 0)) return null;
  return (
    <section className={styles.group} aria-label={tx("Copies of this game")} data-testid="copies">
      <div className={styles.head}>
        <b>{tx("Copies")}</b>
        {copies && <span className={styles.count}>{copies.length}</span>}
      </div>
      {error && (
        <p className={styles.note} title={error}>
          {tx("The engine did not list its copies.")}
        </p>
      )}
      {copies?.length === 0 && <p className={styles.note}>{tx("No agent has a copy of this game now.")}</p>}
      {copies?.map((copy) => (
        <CopyRow key={copy.copy} copy={copy} />
      ))}
    </section>
  );
}

function CopyRow({ copy }: { copy: EngineCopy }) {
  const tx = useTx();
  const busy = useCopies((s) => s.busy);
  const said = useCopies((s) => s.said[copy.copy]);
  const { name: who, task, tone, working } = useHand(copy);
  const now = useNowEverySecond();
  // Alive: who is at work on it, and when the editor saw its last change come in.
  const ago = agoWords(seenChange(`copy:${copy.copy}`, copy.last_change?.n, now), now, tx);
  const { word, state } = copyState(copy);
  const behind = copy.behind ?? 0;
  const step = copy.step;
  const from = copy.base?.landing ?? 0;
  const files = copy.files ?? [];
  const says = copy.says ?? [];
  // A file that is not text (a picture) has no line and no counts: it is named bare.
  const changed = files.map(
    (f) =>
      `${f.path}${f.line == null ? "" : `:${f.line}`}${f.added == null || f.removed == null ? "" : ` +${f.added} −${f.removed}`}`,
  );
  const test = copy.test;
  const stale = !!(test && copy.last_change && (test.n ?? 0) < (copy.last_change.n ?? 0));
  const tested = test && !stale ? copyTestWords(test) : null;
  const doing = busy?.copy === copy.copy ? busy.what : null;
  // What the person does next after a held or refused landing is on the row: Rebase, then Land.
  const rebase = behind > 0 || said?.state === "held" || (said?.what === "land" && said.state === "refused");
  const keeps = useCopies((s) => s.keeps);
  // A copy found with no record of where it began can only be dropped (r196).
  const unknown = copy.base === null || copy.base === undefined;
  const parked = copy.state === "parked";
  return (
    <div
      className={styles.copy}
      role="group"
      aria-label={tx`The copy of ${who}`}
      data-copy={copy.copy}
      data-tone={tone ?? undefined}
      data-working={working || undefined}
    >
      <div className={styles.top}>
        {task ? (
          <button
            type="button"
            className={styles.who}
            title={tx`Open ${who}'s conversation`}
            onClick={() => openTask(task)}
          >
            {who}
          </button>
        ) : (
          <span className={styles.who}>{who}</span>
        )}
        <span className={styles.state} data-state={state}>
          {state === "behind"
            ? tx`behind by ${behind}`
            : parked && behind > 0
              ? tx`parked · behind by ${behind}`
              : tx(word)}
        </span>
      </div>
      {(working || ago) && (
        <span className={styles.live} data-testid="copy-live">
          {[working ? tx("working") : null, ago].filter(Boolean).join(" · ")}
        </span>
      )}
      {copy.about && <span className={styles.about}>{copy.about}</span>}
      <dl className={styles.facts}>
        <dt>{tx("Plays")}</dt>
        <dd>
          {unknown
            ? tx("found with no record of where it began: it can only be dropped")
            : parked
              ? tx`parked at step ${step}, from landing ${from}`
              : tx`its own copy at step ${step}, from landing ${from}`}
        </dd>
        {(copy.hand === null || copy.hand === undefined) && (
          <>
            <dt>{tx("Hand")}</dt>
            <dd data-state="quiet">{keeps ? tx("no one's: Hand over gives it to a conversation") : tx("no one's")}</dd>
          </>
        )}
        <dt>{tx("Changed")}</dt>
        <dd className={changed.length ? styles.mono : undefined} data-state={changed.length ? undefined : "quiet"}>
          {changed.length ? changed.join(" · ") : tx("nothing yet")}
        </dd>
        <dt>{tx("Says")}</dt>
        <dd data-state={says.length ? undefined : "quiet"}>{says.length ? says.join(", ") : tx("nothing yet")}</dd>
        <dt>{tx("Test")}</dt>
        <dd data-state={tested ? undefined : "quiet"} title={tested?.why ?? undefined}>
          {!test ? tx("none yet") : stale ? tx("none since its last change") : <Words said={tested!} />}
        </dd>
      </dl>
      <div className={styles.actions}>
        {unknown ? null : (
          <>
            <button type="button" disabled={busy !== null} onClick={() => void testCopy(copy)}>
              {doing === "test" ? tx("Testing…") : tx("Test")}
            </button>
            {rebase && (
              <button type="button" disabled={busy !== null} onClick={() => void rebaseCopy(copy)}>
                {tx("Rebase")}
              </button>
            )}
            <button type="button" disabled={busy !== null || files.length === 0} onClick={() => void landCopy(copy)}>
              {doing === "land" ? tx("Landing…") : tx("Land")}
            </button>
            {keeps &&
              (parked ? (
                <button type="button" disabled={busy !== null} onClick={() => void wakeCopy(copy)}>
                  {tx("Wake")}
                </button>
              ) : (
                <button type="button" disabled={busy !== null} onClick={() => void parkCopy(copy)}>
                  {tx("Park")}
                </button>
              ))}
            {keeps && <HandOver copy={copy} hand={task} />}
            {files.length > 0 && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void executeAction("studio.sendBack.open", { copy: copy.copy })}
              >
                {tx("Send back")}
              </button>
            )}
          </>
        )}
        <button type="button" disabled={busy !== null} onClick={() => void dropCopy(copy)}>
          {tx("Drop")}
        </button>
      </div>
      {said && <Answer said={said} />}
      <SendBackForm target={`copy:${copy.copy}`} />
    </div>
  );
}

/** Hands the copy to one of the editor's conversations (not the one it has): its agent joins it from its next session. */
function HandOver({ copy, hand }: { copy: EngineCopy; hand: string | null }) {
  const tx = useTx();
  const busy = useCopies((s) => s.busy);
  const tasks = useAgents((s) => s.tasks);
  useAgents((s) => s.providers);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const others = [...tasks.values()].filter((t) => t.id !== hand && t.status !== "archived");
  const items: MenuItem[] = others.length
    ? others.map((t) => {
        const name = providerName(t.provider);
        return {
          label: t.title ? `${name} · ${t.title}` : name,
          verbatim: true,
          run: () => void giveCopy(copy, t.id, name),
        };
      })
    : [{ label: tx("No other conversation on this game"), disabled: true }];
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy !== null}
        onClick={() => setOpen(!open)}
      >
        {tx("Hand over")}
      </button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        items={items}
        placement="bottom-start"
        aria-label={tx("Hand the copy to")}
      />
    </>
  );
}

/** A state word in its ink, then the short line. */
function Words({ said }: { said: Said }) {
  return (
    <>
      <b className={styles.word} data-state={said.state}>
        {said.word}
      </b>
      {said.short && <span>{` · ${said.short}`}</span>}
    </>
  );
}

/** A short line with the engine's sentence behind Why (at most three lines, then it scrolls). */
export function Explained({ why, status, children }: { why: string | null; status?: string; children: ReactNode }) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.answer} role={status ? "status" : undefined} data-state={status} title={why ?? undefined}>
      <p className={styles.said}>
        {children}
        {why && (
          <button type="button" className={styles.why} aria-expanded={open} onClick={() => setOpen(!open)}>
            {tx("Why")}
          </button>
        )}
      </p>
      {open && why && <p className={styles.because}>{why}</p>}
    </div>
  );
}

/** The answer to a press, on the row pressed: its words, the engine's sentence behind Why. */
export function Answer({ said }: { said: Said }) {
  return (
    <Explained why={said.why} status={said.state}>
      <Words said={said} />
    </Explained>
  );
}
