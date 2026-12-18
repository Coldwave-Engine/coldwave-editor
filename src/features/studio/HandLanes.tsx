/**
 * A lane for each hand in the game, under the timeline's own: the person's and each agent's,
 * a mark at the step of each change the engine saw the hand make, named as the engine names
 * it, and an agent's own playhead where it last acted. A press on a mark goes to its step; a
 * press on an agent's name opens its conversation; while it works, the eye makes the picture
 * follow its hand. The name stands whole in the timeline's name column; a name too long for it
 * (past about 14 letters) is cut as the frame cuts it, whole in its title.
 * Drawn only while an agent is in the game.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { openTask, useAgents } from "@/features/agents/store";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useTwoHandsShown } from "./twoHands";
import { TwoHandsLanes } from "./TwoHandsLanes";
import { followHand, handLanes, useHandWrites, type HandLane, type HandMark } from "./hands";
import { useParty } from "./party";
import { share, type Span } from "./span";
import { clock, STEPS_PER_SECOND } from "./time";
import surface from "./Surface.module.css";
import styles from "./Hands.module.css";

/** Marks nearer than this many pixels of a 740 px track are one mark. */
const NEAR = 0.012;
/** A mark's words are drawn when the next mark is at least this share of the track away. */
const ROOM = 0.12;

/** The lanes of everyone in the game; `top` is where the ruler starts in the rows (under a long run's strip). */
export function HandLanes({ span, top }: { span: Span; top: number }) {
  const hands = useParty((s) => s.hands);
  const moved = useParty((s) => s.clock);
  const writes = useHandWrites((s) => s.writes);
  const tasks = useAgents((s) => s.tasks);
  const together = useTwoHandsShown();
  if (together || !hands || !writes) return <TwoHandsLanes span={span} />;
  const lanes = handLanes(hands, writes, moved, (task) => tasks.get(task)?.status);
  return (
    <>
      <TwoHandsLanes span={span} />
      {lanes.map((lane) => (
        <Lane key={lane.hand} lane={lane} span={span} top={top} />
      ))}
    </>
  );
}

/** Marks at one place are one mark, named for the newest; its title lists them all. */
function bunched(marks: readonly HandMark[], span: Span) {
  const shown: { at: number; step: number; label: string; title: string; n: number; count: number }[] = [];
  for (const m of marks) {
    if (m.step < span.from || m.step > span.to) continue;
    const at = share(span, m.step);
    const last = shown.at(-1);
    const line = `${clock(m.step)} · ${m.label}`;
    if (last && at - last.at < NEAR) {
      last.label = m.label;
      last.title += `\n${line}`;
      last.n = m.n;
      last.count += 1;
    } else shown.push({ at, step: m.step, label: m.label, title: line, n: m.n, count: 1 });
  }
  return shown;
}

function Lane({ lane, span, top }: { lane: HandLane; span: Span; top: number }) {
  const tx = useTx();
  const follow = useHandWrites((s) => s.follow === lane.hand);
  const row = useRef<HTMLDivElement>(null);
  // The playhead's line runs from the ruler down to this lane: as far up as the lane stands under it.
  const [above, setAbove] = useState(0);
  useLayoutEffect(() => {
    const at = row.current?.offsetTop ?? 0;
    if (at !== above) setAbove(at);
  });
  const marks = bunched(lane.marks, span);
  const who = lane.who;
  const edits = lane.marks.length;
  const seconds: number[] = [];
  for (let s = Math.ceil(span.from / STEPS_PER_SECOND); s * STEPS_PER_SECOND <= span.to; s++) seconds.push(s);
  const head = lane.head !== null && lane.head >= span.from && lane.head <= span.to ? lane.head : null;
  const newest = lane.marks.at(-1)?.n;
  const headAt = head === null ? "" : clock(head);
  return (
    <div
      ref={row}
      className={surface.row}
      data-row="hand"
      data-hand={lane.hand}
      data-tone={lane.tone ?? undefined}
      role="group"
      aria-label={lane.kind === "agent" ? tx`${who}'s changes` : tx("Your changes")}
    >
      <span className={`${surface.rowName} ${styles.laneName}`}>
        {lane.kind === "agent" && lane.task ? (
          <button
            type="button"
            className={styles.who}
            title={tx`Open ${who}'s conversation`}
            data-name={who}
            onClick={() => openTask(lane.task!)}
          >
            {who}
          </button>
        ) : (
          <span className={lane.kind === "agent" ? styles.who : undefined} title={who} data-name={who}>
            {who}
          </span>
        )}
        {/* At work, the eye that makes the picture follow it; otherwise how much it changed. */}
        {lane.working ? (
          <button
            type="button"
            className={`${kit.ib} ${styles.eye}`}
            aria-pressed={follow}
            aria-label={tx`Follow ${who}`}
            title={tx`Follow ${who}: the picture goes where its hand is`}
            onClick={() => followHand(lane.hand)}
          >
            <Icon name="eye" small />
          </button>
        ) : (
          // The name stands whole: a lane with no change says nothing more; one with changes,
          // how many, in what room the name leaves (all of it in its title).
          edits > 0 && (
            <small className={styles.edits} title={edits === 1 ? tx("1 edit") : tx`${edits} edits`}>
              {edits === 1 ? tx("1 edit") : tx`${edits} edits`}
            </small>
          )
        )}
      </span>
      <div className={`${surface.track} ${styles.lane}`}>
        <i className={styles.line} aria-hidden="true" />
        {seconds.map((s) => (
          <i
            key={s}
            className={styles.second}
            aria-hidden="true"
            style={{ left: `${share(span, s * STEPS_PER_SECOND) * 100}%` }}
          />
        ))}
        {head !== null && (
          <i
            className={styles.head}
            data-hand-head={head}
            title={tx`${who} is at ${headAt}`}
            style={{ left: `${share(span, head) * 100}%`, top: top + 1 - above }}
          />
        )}
        {marks.map((m, i) => {
          const next = marks[i + 1];
          const roomy = !next || next.at - m.at >= ROOM;
          const atWork = lane.working && m.n === newest;
          return (
            <button
              key={m.n}
              type="button"
              className={styles.mark}
              data-step={m.step}
              data-at-work={atWork || undefined}
              style={{ left: `${m.at * 100}%` }}
              title={m.title}
              aria-label={m.title.split("\n").at(-1)}
              onClick={() => void executeAction("studio.game.seek", m.step)}
            >
              <i aria-hidden="true" />
              {roomy && <span className={styles.markText}>{m.count > 1 ? `${m.label} ×${m.count}` : m.label}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
