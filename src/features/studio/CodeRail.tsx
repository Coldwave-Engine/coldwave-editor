/**
 * What the small rail beside the text carries on its one line, as the Editor frame's Code state
 * draws it: what each step took, a bar a pair of pixels rising from the line (a spike in the
 * caution's colour), and each change an agent's hand made, a diamond in the agent's colour on the
 * line. The steps are the Step cost lane's own (profile.steps); the hands are the lanes' own
 * (session.writes), which are not drawn as rows of their own here.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useAgents } from "@/features/agents/store";
import { handLanes, useHandWrites } from "./hands";
import { useParty } from "./party";
import { share, type Span } from "./span";
import { costColumns, setCostShape, SPIKE_MS, useStepCost } from "./stepCost";
import { clock } from "./time";
import own from "./CodeGame.module.css";

/** A bar every 2 px, 1 wide; 1 px at rest and 2.2 px a millisecond, at most 14: the frame's. */
const EVERY = 2;
const TALLEST = 14;
export const barHeight = (ms: number) => Math.min(TALLEST, 1 + ms * 2.2);

export function CodeRail({ span }: { span: Span }) {
  const at = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = at.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watcher?.observe(el);
    return () => watcher?.disconnect();
  }, []);
  const count = Math.floor(width / EVERY);
  useEffect(() => {
    if (count > 0) setCostShape(count, span.to, span.from);
  }, [count, span.from, span.to]);
  const steps = useStepCost((s) => s.steps);
  const columns = costColumns(steps, count, (step) => (share(span, step) * width) / EVERY);
  let calm = "";
  let spikes = "";
  columns.forEach((c, i) => {
    if (!c) return;
    const bar = `M${i * EVERY + 0.5} ${TALLEST}v-${barHeight(c.ms).toFixed(1)}`;
    if (c.ms > SPIKE_MS) spikes += bar;
    else calm += bar;
  });
  const hands = useParty((s) => s.hands);
  const moved = useParty((s) => s.clock);
  const writes = useHandWrites((s) => s.writes);
  const tasks = useAgents((s) => s.tasks);
  const agents =
    hands && writes
      ? handLanes(hands, writes, moved, (task) => tasks.get(task)?.status).filter((l) => l.kind === "agent")
      : [];
  return (
    <div ref={at} className={own.rail} data-code-rail="">
      <svg className={own.bars} width={width} height={TALLEST} aria-hidden="true">
        <path d={calm} data-cost="calm" />
        <path d={spikes} data-cost="spike" />
      </svg>
      {agents.flatMap((lane) =>
        lane.marks
          .filter((m) => m.step >= span.from && m.step <= span.to)
          .map((m) => (
            <button
              key={`${lane.hand}:${m.n}`}
              type="button"
              className={own.hand}
              data-hand={lane.hand}
              data-tone={lane.tone ?? undefined}
              data-step={m.step}
              style={{ left: `${share(span, m.step) * 100}%` }}
              title={`${clock(m.step)} · ${lane.who} · ${m.label}`}
              aria-label={`${lane.who} · ${m.label}`}
              onClick={() => void executeAction("studio.game.seek", m.step)}
            />
          )),
      )}
    </div>
  );
}
