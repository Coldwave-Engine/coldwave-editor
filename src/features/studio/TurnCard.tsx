/**
 * What came of an agent's finished turn, under its last row (agents frames 2 and 5). With the
 * conversation alone it is a card: the game's picture at the moment the change first shows,
 * "room1, playable from 0:06.4", the turn's steps, time and steps that could not be done, the
 * one step of Undo that takes the whole turn back while nothing of it is decided, and Play
 * from, which goes to that moment of the run the game records and plays on from it. Beside the game it is one line of the same words.
 * Shown only for a turn whose change came on trial here.
 */
import { useEffect, useRef } from "react";
import type { AgentEntry, AgentTask } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { clockOf } from "./ConversationHead";
import { lastShown, onShown, shownCanvas } from "./frames";
import { useGameTest } from "./gameTest";
import { useStudioLayout } from "./layout";
import { useStudio } from "./store";
import { clock } from "./time";
import { turnUndoable, useTrial, type TrialState } from "./trial";
import { firstShows, lastTurn, sceneName, turnCounts, turnTitle, turnUndoWords } from "./turnDone";
import styles from "./TurnCard.module.css";

/** A turn begins a moment after its request is stamped (or, by another clock, before). */
const SLACK_MS = 1500;

/** Whether the change on trial, or a decision about one, is the turn's sent at `sentMs`. */
function madeBy(trial: Pick<TrialState, "turn" | "decisions">, sentMs: number): boolean {
  if (trial.turn && trial.turn.asked + SLACK_MS >= sentMs) return true;
  return trial.decisions.some(
    (d) => (d.kind === "kept" || d.kind === "putBack") && d.asked !== undefined && d.asked + SLACK_MS >= sentMs,
  );
}

/** The game's picture of `step`: captured at once when supported, else when the game shows it. */
export function Moment({ step }: { step: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const project = useStudio((s) => s.project);
  const scene = useStudio((s) => s.scene);
  const phase = useStudio((s) => s.phase);
  useEffect(() => {
    let gone = false;
    const into = canvas.current;
    if (into) {
      into.getContext("2d")?.clearRect(0, 0, into.width, into.height);
      delete into.dataset.step;
    }
    if (phase !== "ready") return;
    const paint = (from: HTMLCanvasElement | HTMLImageElement) => {
      const into = canvas.current;
      if (gone || !into || !from.width || !from.height) return;
      const g = into.getContext("2d");
      if (!g) return;
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, into.width, into.height);
      // The whole picture, its middle in the card's: cut at the sides when it is wider.
      const scale = Math.max(into.width / from.width, into.height / from.height);
      const [w, h] = [from.width * scale, from.height * scale];
      g.drawImage(from, (into.width - w) / 2, (into.height - h) / 2, w, h);
      into.dataset.step = String(step);
    };
    const draw = () => {
      const from = shownCanvas();
      if (from && lastShown()?.step === step) paint(from);
    };
    draw();
    const stop = onShown(draw);
    // The host returns null when frame.capture has no step input. This picture stays local:
    // feeding it to the game's display would move its clock and the timeline's kept range.
    void call(commands.engineCaptureAt(step))
      .then(async (frame) => {
        if (gone || !frame || frame.step !== step) return;
        const image = new Image();
        image.src = `data:image/png;base64,${frame.png}`;
        await image.decode();
        paint(image);
      })
      .catch(() => {}); // A refused or unreadable picture keeps the live-frame fallback.
    return () => {
      gone = true;
      stop();
    };
  }, [step, project, scene, phase]);
  return <canvas ref={canvas} width={96} height={54} className={styles.moment} aria-hidden="true" />;
}

export function TurnCard({ task, entries }: { task: AgentTask; entries: readonly AgentEntry[] }) {
  const tx = useTx();
  const turn = lastTurn(entries);
  const trial = useTrial();
  const test = useGameTest((s) => s.result);
  const scene = useStudio((s) => s.scene);
  const alone = useStudioLayout((s) => s.layout === "focus");
  if (!turn || task.status !== "ready" || !madeBy(trial, turn.sentMs)) return null;
  const step = firstShows(test);
  const title = turnTitle(sceneName(scene), step, tx);
  const counts = turnCounts(turn, turn.tookMs === null ? null : clockOf(turn.tookMs), tx);
  if (!alone) {
    return (
      <div className={styles.line} data-turn-card="line">
        <Icon name="scene" small />
        <b>{title}</b>
        <span className={kit.mn}>{counts}</span>
      </div>
    );
  }
  const undo = turnUndoable(trial);
  const key = shortcutLabel("studio.step.undo");
  const at = clock(step);
  return (
    // The stream gives its rows the measure: the card stands 24 in from it, as the steps' words do.
    // The conversation ends at the card: the trial bar's own 12 (and its line) under it, no more.
    <div className={styles.end}>
      <div className={styles.card} data-turn-card="card" role="group" aria-label={tx("What came of the turn")}>
        <Moment step={step} />
        <div className={styles.words}>
          <b>{title}</b>
          <span className={kit.mn}>{counts}</span>
        </div>
        <span className={styles.ends}>
          {undo && (
            <button
              type="button"
              className={styles.undo}
              disabled={trial.busy}
              title={tx("Takes back everything the turn changed, as one step")}
              onClick={() => void executeAction("studio.step.undo")}
            >
              <Icon name="undo" small />
              <span>
                {turnUndoWords(
                  trial.changes.map((c) => c.path),
                  tx,
                )}
              </span>
              {key && <span className={kit.kbd}>{key}</span>}
            </button>
          )}
          <button type="button" className={kit.btn} onClick={() => void executeAction("studio.run.playFrom", { step })}>
            <Icon name="play" small solid />
            {tx`Play from ${at}`}
          </button>
        </span>
      </div>
    </div>
  );
}
