/**
 * A change on trial, in two places: over the picture, the kept game left of a divider that
 * can be dragged; and in the line under the game, what changed with Keep and Not this one.
 */
import { useEffect, useRef, type PointerEvent, useLayoutEffect } from "react";
import clsx from "clsx";
import kit from "@/ui/kit/Kit.module.css";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { T } from "@/ui";
import { useNarrow } from "./narrow";
import { useTwoHandsComparison } from "./twoHandsCompare";
import { TwoHandsEvidence } from "./TwoHandsEvidence";
import { usePause } from "./pause";
import { attachBefore, useTrial } from "./trial";
import { tweakText, useTweaks } from "./tweaks";
import { useStudio } from "./store";
import { TrialDrawer } from "./TrialDrawer";
import { countsOf, nameAt, useTrialFiles } from "./trialFiles";
import styles from "./Surface.module.css";
import review from "./Review.module.css";
import { AskAbove } from "./AskAbove";
import { SendBackAbove } from "./SendBack";
import { useSendBack } from "./sendBackModel";
import { composerHasWords } from "./sendBackActions";
import { ShellLine } from "./ShellLine";
import { useAgents } from "@/features/agents/store";

/** The ruler along the view's top, which the line starts under. */
const RULER = 16;

/** The room a side's name takes over the picture's top edge, clear of the ruler and the tools. */
const ROOM_OVER = 26;

/** A step of the divider for one press of an arrow key. */
const NUDGE = 0.02;

/** Held, the picture is before everywhere; let go, the line is where it was. */
const BEFORE_KEY = "\\";

/** While the two are compared: holding the key puts the line at the picture's right edge. */
function useHoldForBefore() {
  useEffect(() => {
    let was: number | null = null;
    const typing = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable='true'], .cm-editor");
    const down = (e: KeyboardEvent) => {
      if (e.key !== BEFORE_KEY || e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      e.preventDefault();
      if (was !== null) return;
      was = useTrial.getState().divide;
      void executeAction("studio.trial.divide", 1);
    };
    const up = (e: KeyboardEvent | FocusEvent) => {
      if (was === null || ("key" in e && e.key !== BEFORE_KEY)) return;
      void executeAction("studio.trial.divide", was);
      was = null;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", up);
      if (was !== null) void executeAction("studio.trial.divide", was);
    };
  }, []);
}

/** Inside the picture's frame: the kept game up to the divider, and the divider itself. */
export function BeforeAfter() {
  const two = useTwoHandsComparison();
  return two ? <TwoHandsEvidence /> : <TrialBeforeAfter />;
}

function TrialBeforeAfter() {
  const tx = useTx();
  const divide = useTrial((s) => s.divide);
  const ref = useRef<HTMLDivElement>(null);
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const frame = ref.current?.parentElement?.getBoundingClientRect();
    if (!frame || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    void executeAction("studio.trial.divide", (e.clientX - frame.left) / frame.width);
  };
  const percent = `${divide * 100}%`;
  useHoldForBefore();
  // The line spans the view, not only the picture: how far the view reaches over and under the
  // picture is measured each time this is drawn (the picture moves with the lens).
  useLayoutEffect(() => {
    const line = ref.current;
    const frame = line?.parentElement?.getBoundingClientRect();
    const view = line?.closest("[data-stage]")?.getBoundingClientRect();
    if (!line || !frame || !view) return;
    const over = Math.max(0, frame.top - view.top - RULER);
    line.style.setProperty("--over", `${over}px`);
    // The names go over the picture only where they clear the tools that float over the view's top.
    const stage = line.closest("[data-stage]");
    const tools = Math.max(
      0,
      ...[...(stage?.querySelectorAll('[role="toolbar"]') ?? [])].map((t) => t.getBoundingClientRect().bottom),
    );
    const room = frame.top - Math.max(view.top + RULER, tools);
    for (const side of line.parentElement?.querySelectorAll<HTMLElement>("[data-side]") ?? [])
      side.toggleAttribute("data-above", room >= ROOM_OVER);
    line.style.setProperty("--under", `${Math.max(0, view.bottom - frame.bottom)}px`);
  });
  return (
    <>
      <canvas
        ref={attachBefore}
        className={styles.before}
        role="img"
        aria-label={tx("The game before the change")}
        data-testid="studio-before"
        style={{ clipPath: `inset(0 ${100 - divide * 100}% 0 0)` }}
      />
      {/* Each side says what it is, at the line: before to its left, after to its right. */}
      <span
        className={clsx(kit.tag, review.side)}
        data-side="before"
        aria-hidden
        style={{ right: `${100 - divide * 100}%` }}
      >
        <T>Before</T>
        <span className={kit.q}>
          <T>the run as kept</T>
        </span>
      </span>
      <span className={clsx(kit.tag, review.side)} data-side="after" aria-hidden style={{ left: percent }}>
        <b className={review.strong}>
          <T>After</T>
        </b>
        <span className={kit.q}>
          <T>with the changes on trial</T>
        </span>
      </span>
      <div
        ref={ref}
        className={clsx(styles.divider, review.divider)}
        title={tx("Drag: before on the left, after on the right")}
        role="slider"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label={tx("Divider between before and after")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(divide * 100)}
        style={{ left: percent }}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          e.preventDefault();
        }}
        onPointerMove={drag}
        onKeyDown={(e) => {
          const by = e.key === "ArrowLeft" ? -NUDGE : e.key === "ArrowRight" ? NUDGE : 0;
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          void executeAction("studio.trial.divide", divide + by * (e.shiftKey ? 5 : 1));
        }}
      >
        <svg className={review.grip} viewBox="0 0 23 28" aria-hidden="true">
          <rect x=".5" y=".5" width="22" height="27" rx="5" />
          <path d="M9 10l-3.5 4 3.5 4M14 10l3.5 4-3.5 4" />
        </svg>
      </div>
    </>
  );
}

/** At the picture's foot while the two are compared: what is shown, at which step, and how to move it. */
export function CompareTag() {
  const two = useTwoHandsComparison();
  const tx = useTx();
  const step = useStudio((s) => s.step);
  if (two) return null;
  return (
    <div className={clsx(kit.tag, review.foot)} data-over-picture="" data-testid="studio-compare-tag">
      <b className={review.strong}>{tx("Before | After")}</b>
      <span className={kit.q}>{tx`step ${step} · drag the line · hold`}</span>
      <span className={kit.kbd}>{BEFORE_KEY}</span>
      <span className={kit.q}>{tx("for before everywhere")}</span>
    </div>
  );
}

/**
 * At the picture's foot while something is on trial and the two are not compared: the picture
 * is the game after the change, and holding the key shows the game before it everywhere (the
 * comparison is begun with the line at the picture's right edge, and ended when the key is let go).
 */
export function TrialTag() {
  const tx = useTx();
  const count = useTrial((s) => s.changes.length);
  const comparing = useTrial((s) => s.comparing);
  const held = useRef(false);
  useEffect(() => {
    if (count === 0) return;
    let was: number | null = null;
    let begun: Promise<unknown> | null = null;
    const typing = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable='true'], .cm-editor");
    const down = (e: KeyboardEvent) => {
      if (e.key !== BEFORE_KEY || e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      // Compared already: the key is the comparison's own (useHoldForBefore).
      if (was !== null || useTrial.getState().comparing) return;
      e.preventDefault();
      was = useTrial.getState().divide;
      held.current = true;
      begun = executeAction("studio.trial.divide", 1).then(() => executeAction("studio.trial.compare"));
    };
    const up = (e: KeyboardEvent | FocusEvent) => {
      if (was === null || ("key" in e && e.key !== BEFORE_KEY)) return;
      const back = was;
      was = null;
      void begun?.then(async () => {
        held.current = false;
        if (useTrial.getState().comparing) await executeAction("studio.trial.compare");
        await executeAction("studio.trial.divide", back);
      });
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", up);
    };
  }, [count]);
  if (count === 0 || comparing) return null;
  return (
    <div className={clsx(kit.tag, review.foot)} data-over-picture="" data-testid="studio-trial-tag">
      <b className={review.strong}>{tx("After")}</b>
      <span className={kit.q}>
        {count === 1 ? tx("1 change on trial · hold") : tx`${count} changes on trial · hold`}
      </span>
      <span className={kit.kbd}>{BEFORE_KEY}</span>
      <span className={kit.q}>{tx("for before")}</span>
    </div>
  );
}

/** In the line under the game: what is on trial and the two ways to end it. */
export function TrialLine() {
  const tx = useTx();
  const changes = useTrial((s) => s.changes);
  const comparing = useTrial((s) => s.comparing);
  const busy = useTrial((s) => s.busy);
  const problem = useTrial((s) => s.problem);
  const canUndo = useTrial((s) => s.canUndo);
  const last = useTrial((s) => s.decisions.at(-1));
  const held = usePause((s) => s.pause !== null);
  const counts = useTrialFiles((s) => s.counts);
  const lines = useTrialFiles((s) => s.changedLines);
  // An agent's turn's change, its conversation in the column, and words of the person's in its
  // composer: "On trial", Compare, Keep and Send back, filled, which sends those words back with
  // the change off trial (agents frame 9). With no words: Compare, Not this one, Keep (frame 1).
  const turn = useTrial((s) => s.turn !== null);
  const words = useAgents(composerHasWords);
  const sendBack = turn && words;
  const sending = useSendBack((s) => s.busy);
  const sentBack = useSendBack((s) => s.said.trial?.sent === true);
  // The shared pane is 300 wide: the count is short there, so the three buttons stay whole.
  const short = useNarrow((n) => n.shared);
  if (changes.length === 0) {
    // Not this one asks nothing, because it can be taken back from here. Sent back, the line
    // above says so with its own way back.
    if (!canUndo || !last || sentBack) return null;
    const file = last.files[0]!;
    const count = last.files.length;
    return (
      <div className={styles.trial} data-testid="studio-trial-undo" role="group" aria-label={tx("A change put back")}>
        <span
          className={styles.trialText}
          title={problem ?? last.files.join("\n")}
          data-problem={problem ? "" : undefined}
        >
          {problem ?? (count === 1 ? tx`${file} put back` : tx`${count} files put back`)}
        </span>
        <button
          type="button"
          className={styles.quietButton}
          disabled={busy}
          onClick={() => void executeAction("studio.step.undo", { sure: true })}
        >
          <T>Undo</T>
        </button>
      </div>
    );
  }
  const file = changes[0]!.path;
  const count = changes.length;
  return (
    <div
      className={styles.trial}
      data-testid="studio-trial"
      data-trial-bar=""
      data-trial-foot={comparing ? undefined : ""}
      role="group"
      aria-label={tx("A change on trial")}
    >
      <span
        className={styles.trialText}
        title={problem ?? changes.map((c) => c.path).join("\n")}
        data-problem={problem ? "" : undefined}
      >
        {problem ??
          (sendBack
            ? tx("On trial")
            : short
              ? tx`${count} on trial`
              : count === 1
                ? tx("1 change on trial")
                : tx`${count} changes on trial`)}
      </span>
      {!problem && !sendBack && (
        <span className={review.names} data-trial-names="">
          {changes.map((c) => [nameAt(c.path, lines), countsOf(counts, c.path)].filter(Boolean).join(" ")).join(" · ")}
        </span>
      )}
      <button
        type="button"
        className={styles.quietButton}
        aria-pressed={comparing}
        title={tx`${file}: before and after, on one run`}
        disabled={busy || (held && !comparing)}
        onClick={() => void executeAction("studio.trial.compare")}
      >
        <T>Compare</T>
      </button>
      {!sendBack && (
        <button
          type="button"
          className={styles.quietButton}
          disabled={busy}
          onClick={() => void executeAction("studio.trial.discard")}
        >
          {count === 1 ? <T>Not this one</T> : <T>Not these</T>}
        </button>
      )}
      <button
        type="button"
        className={sendBack ? styles.quietButton : styles.primary}
        disabled={busy}
        onClick={() => void executeAction("studio.trial.keep")}
      >
        <T>Keep</T>
      </button>
      {sendBack && (
        <button
          type="button"
          className={styles.primary}
          title={tx("Take it off trial and send your words, with the chips, as its next turn")}
          disabled={busy || sending}
          onClick={() => void executeAction("studio.sendBack.words")}
        >
          <T>Send back</T>
        </button>
      )}
    </div>
  );
}

/** In the conversation: values set by hand that no file has a line for. */
export function TweakLine() {
  const tx = useTx();
  const unwritten = useTweaks((s) => s.unwritten);
  if (unwritten.length === 0) return null;
  const count = unwritten.length;
  return (
    <div className={styles.trial} data-testid="studio-tweaks" role="group" aria-label={tx("Values set by hand")}>
      <span className={styles.trialText} title={unwritten.map(tweakText).join("\n")}>
        {count === 1 ? tx("1 value is only in the running game") : tx`${count} values are only in the running game`}
      </span>
      <button type="button" className={styles.quietButton} onClick={() => void executeAction("studio.tweaks.ask")}>
        <T>Ask the agent to keep it</T>
      </button>
    </div>
  );
}

/**
 * The change's entry at the foot of the conversation: what changed, and what the person may
 * do about it. Nothing is shown when there is nothing to decide.
 */
export function ChangeEntry() {
  return (
    <div className={styles.entry} data-change-entry="">
      <AskAbove />
      <SendBackAbove />
      <TrialLine />
      <TrialDrawer />
      <TweakLine />
      <ShellLine />
    </div>
  );
}
