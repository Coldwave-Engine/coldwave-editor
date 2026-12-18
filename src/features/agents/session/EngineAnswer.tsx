/**
 * The engine's answer under its step, in a game's conversation, as a card: a change's proof
 * (how the run ends before and after, every part it did not say, what it must still come to,
 * the verdict, and the calls the engine says to make next), why frames are slow, and the
 * engine's verdict on a faster copy. Land is the person's: the agent proves, the person lands.
 * A next call goes to the composer as the agent's next ask, for the person to send.
 */
import type { AgentEntry } from "@/bindings";
import { createContext, useContext, useEffect, useRef } from "react";
import { executeAction, getAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import clsx from "clsx";
import { engineTool } from "./engineSteps";
import {
  engineAnswer,
  nextAsk,
  nextLabel,
  type EngineAnswer,
  type NextCall,
  type Proof,
  type Summary,
  type Verdict,
} from "./engineAnswers";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./EngineAnswer.module.css";

/** The Profiler's action that keeps an optimize verdict on its own card (the Profiler's, when it is there). */
const NOTE_VERDICT = "studio.profiler.noteVerdict";
const PRIMARY = clsx(kit.btn, kit.forward);
const QUIET = clsx(kit.btn, kit.quiet);

/** The most rows of the ending, and of the parts, before "and N more". */
const ROWS = 4;

/** Puts an ask in the composer with its tags, by the editor's one way to ask the agent (studio.agent.ask). */
function ask(about: { words: string; thing?: string; step?: number }) {
  void executeAction("studio.agent.ask", about);
}

function land(copy: string | null, tx: (text: string) => string) {
  // A copy lands through the engine (copy.land, held to its test again); edits proved aside
  // are written by the agent that made them, and come on trial as any change of its does.
  if (copy) void executeAction("studio.copy.land", { copy });
  else ask({ words: tx("Land it: write the proved edits into the game's files.") });
}

function Signed({ signed }: { signed: string | null }) {
  const tx = useTx();
  if (!signed) return null;
  return (
    <span className={styles.signed} title={signed}>
      <Icon name="check" small />
      {tx("Signed by the engine")}
    </span>
  );
}

function NextButtons({ next, skip }: { next: NextCall[]; skip?: string }) {
  const tx = useTx();
  const calls = next.filter((n) => n.tool !== null && n.tool !== skip);
  return (
    <>
      {calls.map((n, i) => (
        <button
          key={`${n.tool}-${i}`}
          type="button"
          className={QUIET}
          title={n.why}
          onClick={() => ask(nextAsk(n, tx))}
        >
          {nextLabel(n, tx)}
        </button>
      ))}
    </>
  );
}

function ProofCard({ proof }: { proof: Proof }) {
  const tx = useTx();
  const more = (n: number) => (n > ROWS ? <span className={styles.q}>{tx`and ${n - ROWS} more`}</span> : null);
  const failed = proof.expect.filter((e) => !e.holds);
  return (
    <div
      className={styles.card}
      data-testid="engine-proof"
      data-passes={proof.passes || undefined}
      role="group"
      aria-label={tx("The change's proof")}
    >
      <div className={styles.head}>
        <Icon name={proof.passes ? "check" : "x"} small className={proof.passes ? styles.ok : styles.no} />
        <b>{proof.passes ? tx("Proved") : tx("Not proved")}</b>
        {proof.steps !== null && <span className={styles.mn}>{tx`${proof.steps} steps`}</span>}
      </div>
      {/* The engine's own words lead: how the run's ending changed, the first clause of its line. */}
      <p className={styles.ending} title={proof.line}>
        {proof.ending.length
          ? proof.line.split(":")[0]
          : (proof.whyNoEnding ?? (proof.played ? tx("The recorded run ends as it did") : proof.test))}
      </p>
      {proof.ending.length > 0 && (
        <div className={styles.table} role="table" aria-label={tx("How the run ends")}>
          <div className={styles.th} role="row">
            <span role="columnheader">{tx("The run's end")}</span>
            <span role="columnheader">{tx("before")}</span>
            <span role="columnheader">{tx("after")}</span>
          </div>
          {proof.ending.slice(0, ROWS).map((r, i) => (
            <div key={`${r.what}-${i}`} className={styles.tr} role="row">
              <span role="cell" className={styles.mn} title={r.thing ?? undefined}>
                {r.what}
              </span>
              <span role="cell" className={styles.was}>
                {r.was}
              </span>
              <span role="cell" className={styles.now}>
                {r.now}
              </span>
            </div>
          ))}
          {more(proof.ending.length)}
        </div>
      )}
      {proof.played && (
        <div className={styles.kv}>
          <span className={styles.k}>{tx("Also differs")}</span>
          <span className={styles.v}>
            {proof.differs.length === 0 ? (
              <span className={styles.q}>{tx("nowhere it did not say")}</span>
            ) : (
              proof.differs.slice(0, ROWS).map((d) => (
                <span key={d.part} className={styles.part}>
                  <code>{d.part}</code>
                  {d.first !== null && <span className={styles.q}>{tx`from step ${d.first}`}</span>}
                </span>
              ))
            )}
            {more(proof.differs.length)}
          </span>
        </div>
      )}
      {proof.expect.length > 0 && (
        <div className={styles.kv}>
          <span className={styles.k}>{tx("Must still")}</span>
          <span className={styles.v}>
            {proof.expect.map((e) => (
              <span key={e.expect} className={styles.part} data-holds={e.holds || undefined}>
                <Icon name={e.holds ? "check" : "x"} small className={e.holds ? styles.ok : styles.no} />
                <code>{e.expect}</code>
                {!e.holds && e.now !== null && <span className={styles.q}>{tx`is ${e.now}`}</span>}
              </span>
            ))}
          </span>
        </div>
      )}
      {proof.test && (proof.played || proof.whyNoEnding || proof.ending.length > 0) && (
        <p className={styles.say} title={proof.test}>
          {proof.test}
        </p>
      )}
      <div className={styles.foot}>
        {proof.passes && failed.length === 0 && (
          <button
            type="button"
            className={PRIMARY}
            title={
              proof.copy
                ? tx`Lands the copy ${proof.copy} in your game`
                : tx("Asks the agent to write the proved edits; they come on trial")
            }
            onClick={() => land(proof.copy, tx)}
          >
            {tx("Land")}
          </button>
        )}
        <NextButtons next={proof.next} skip="copy_land" />
        <span className={styles.grow} />
        <Signed signed={proof.signed} />
      </div>
    </div>
  );
}

const BOUND: Record<string, string> = {
  gpu: "Bound by the graphics card",
  cpu: "Bound by the processor",
  vsync: "Within the display's refresh",
};

function SummaryCard({ summary }: { summary: Summary }) {
  const tx = useTx();
  const ms = (v: number) => `${v.toFixed(v < 10 ? 2 : 1)} ms`;
  return (
    <div className={styles.card} data-testid="engine-summary" role="group" aria-label={tx("Why frames are slow")}>
      <div className={styles.head}>
        <Icon name="bars" small className={styles.quiet} />
        <b>{summary.bound ? tx(BOUND[summary.bound] ?? summary.bound) : tx("No frame to sum up")}</b>
        <span className={styles.lead}>
          {[
            summary.median !== null ? tx`median ${ms(summary.median)}` : null,
            summary.p99 !== null ? tx`p99 ${ms(summary.p99)}` : null,
            tx`${summary.frames} frames`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {summary.top.length > 0 && (
        <div className={styles.costs} role="table" aria-label={tx("The largest costs a frame")}>
          {summary.top.slice(0, ROWS + 1).map((t, i) => (
            <div key={`${t.name}-${i}`} className={styles.cost} role="row">
              <span role="cell" className={styles.name} title={t.name}>
                {t.name}
              </span>
              <span role="cell" className={styles.at}>
                {t.at && (
                  <button
                    type="button"
                    className={styles.link}
                    title={tx("Go to this line in Code")}
                    onClick={() => void executeAction("studio.profiler.openLine", t.at)}
                  >
                    {t.at}
                  </button>
                )}
              </span>
              <span role="cell" className={styles.mn}>
                {ms(t.ms)}
              </span>
              <span role="cell" className={styles.share}>
                {`${Math.round(t.share * 100)} %`}
              </span>
            </div>
          ))}
        </div>
      )}
      <p className={styles.say}>
        {summary.gpuUnavailable && !summary.text.includes(summary.gpuUnavailable)
          ? `${summary.text} ${summary.gpuUnavailable}`
          : summary.text}
      </p>
      <div className={styles.foot}>
        <button type="button" className={QUIET} onClick={() => void executeAction("studio.profiler.show")}>
          {tx("Open the profiler")}
        </button>
        {summary.spikes > 0 && (
          <span className={styles.q}>
            {summary.spikes === 1 ? tx("1 slow frame caught") : tx`${summary.spikes} slow frames caught`}
          </span>
        )}
      </div>
    </div>
  );
}

const VERDICT: Record<Verdict["verdict"], string> = {
  accepted: "Accepted",
  trade: "A trade",
  rejected: "Rejected",
};

/** Verdicts already handed to the Profiler, by their step's id. */
const noted = new Set<string>();

function VerdictCard({ verdict, id }: { verdict: Verdict; id: string }) {
  const tx = useTx();
  // The same verdict stands on the Profiler's card: handed over once, where the Profiler takes it.
  useEffect(() => {
    if (noted.has(id) || !getAction(NOTE_VERDICT)) return;
    noted.add(id);
    void executeAction(NOTE_VERDICT, { copy: verdict.copy, answer: verdict.answer });
  }, [id, verdict]);
  // Only what the engine calls faster or slower is said so: a ratio within the noise is neither.
  const percent = verdict.ratio === null ? null : Math.round(Math.abs(1 - verdict.ratio) * 100);
  const faster =
    percent === null || verdict.identical === false
      ? null
      : verdict.timed === "faster"
        ? tx`${percent} % faster at the median step`
        : verdict.timed === "slower"
          ? tx`${percent} % slower at the median step`
          : verdict.timed === "within_noise"
            ? tx("as fast, within the noise")
            : null;
  return (
    <div
      className={styles.card}
      data-testid="engine-verdict"
      data-verdict={verdict.verdict}
      role="group"
      aria-label={tx("The engine's verdict")}
    >
      <div className={styles.head}>
        <Icon
          name={verdict.verdict === "rejected" ? "x" : verdict.verdict === "trade" ? "warn" : "check"}
          small
          className={clsx(
            verdict.verdict === "accepted" && styles.ok,
            verdict.verdict === "trade" && styles.amb,
            verdict.verdict === "rejected" && styles.no,
          )}
        />
        <b>{tx(VERDICT[verdict.verdict])}</b>
        {verdict.copy && <span className={styles.mn}>{tx`copy ${verdict.copy}`}</span>}
        <span className={styles.lead}>{faster}</span>
      </div>
      <p className={styles.say}>{verdict.why}</p>
      <div className={styles.kv}>
        <span className={styles.k}>{tx("The game")}</span>
        <span className={styles.v}>
          {verdict.identical === null
            ? verdict.test
            : verdict.identical
              ? tx("the same world at every step")
              : tx("plays otherwise")}
        </span>
      </div>
      {verdict.work && (
        <div className={styles.kv}>
          <span className={styles.k}>{tx("Script work")}</span>
          <span className={clsx(styles.v, styles.mn)}>{`${verdict.work[0]} → ${verdict.work[1]}`}</span>
        </div>
      )}
      <div className={styles.foot}>
        {verdict.verdict !== "rejected" && verdict.copy && (
          <button
            type="button"
            className={verdict.verdict === "accepted" ? PRIMARY : QUIET}
            title={verdict.verdict === "trade" ? tx("Faster, and the pictures change: your call") : undefined}
            onClick={() => land(verdict.copy, tx)}
          >
            {verdict.verdict === "trade" ? tx("Land the trade") : tx("Land")}
          </button>
        )}
        <span className={styles.grow} />
        <Signed signed={verdict.signed} />
      </div>
    </div>
  );
}

/** Cards already brought into view, by their step's id: each is brought once, when it first shows. */
const shownOnce = new Set<string>();

/** The nearest box around `el` that scrolls up and down. */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const y = getComputedStyle(at).overflowY;
    if ((y === "auto" || y === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

export function EngineAnswerCard({ answer, id }: { answer: EngineAnswer; id: string }) {
  const box = useRef<HTMLDivElement>(null);
  // A new card opens on its verdict: once the conversation has kept to its end, its head is in
  // view, not under the pane's head.
  useEffect(() => {
    if (shownOnce.has(id)) return;
    shownOnce.add(id);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const el = box.current;
        const pane = el && scroller(el);
        if (!el || !pane) return;
        const over = pane.getBoundingClientRect().top - el.getBoundingClientRect().top + 8;
        if (over > 0) pane.scrollTop -= over;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [id]);
  return (
    <div ref={box} className={styles.answer} data-answer={id}>
      {answer.kind === "prove" ? (
        <ProofCard proof={answer} />
      ) : answer.kind === "summary" ? (
        <SummaryCard summary={answer} />
      ) : (
        <VerdictCard verdict={answer} id={id} />
      )}
    </div>
  );
}

/**
 * Inside a finished turn's fold its steps draw no card: the turn draws its answers under the
 * fold (TurnAnswers), where the person's Land stays in view.
 */
export const AnswersBelow = createContext(false);

/** The card a step of the engine's draws under itself, unless its turn draws it under the fold. */
export function StepAnswer({ id, answer }: { id: string; answer: EngineAnswer | null }) {
  const below = useContext(AnswersBelow);
  return answer && !below ? <EngineAnswerCard id={id} answer={answer} /> : null;
}

/** A finished turn's latest answer of each kind, under its folded steps. */
export function TurnAnswers({ entries }: { entries: readonly AgentEntry[] }) {
  const latest = new Map<EngineAnswer["kind"], { id: string; answer: EngineAnswer }>();
  for (const e of entries) {
    if (e.type !== "tool" || e.status !== "completed") continue;
    const tool = engineTool(e.title);
    const answer = tool ? engineAnswer(tool, e.output) : null;
    if (answer) latest.set(answer.kind, { id: e.id, answer });
  }
  return (
    <>
      {[...latest.values()].map(({ id, answer }) => (
        <EngineAnswerCard key={id} id={id} answer={answer} />
      ))}
    </>
  );
}
