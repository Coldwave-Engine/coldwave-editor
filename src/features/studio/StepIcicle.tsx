/**
 * The Profiler's picture of one step: an icicle on a time axis. The whole step, its stages in
 * the order they run, each in its own colour, and under the scripts each script's part; from
 * an engine that nests its spans, down to each function and the engine calls it made, at
 * their lines; the axis is the step's alone. What runs after the step (its picture, its sound)
 * is no part of its time: a slim bar of its own under the step's, with its words. Pointed at,
 * a bar says what it is under the bars, or beside the pointer: never over a bar or the axis.
 * A bar too thin to see is drawn a few pixels wide.
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { SPIKE_MS, type StepDetail, type StepSpan } from "./stepCost";
import { isFusionSpan } from "./fusion";
import { grouped } from "./time";
import prof from "./StepProfiler.module.css";

/** The stages of a step, in the order they run. What runs after a step (sound, its picture) is no part of its time. */
export const STAGES = ["input", "ui", "physics", "scripts", "animation", "layout", "events"];
export const SCRIPT = "script ";
/** A bar of the icicle every this many pixels down, this high. */
const ROW = 20;
const BAR = 17;
/** Above the first row: the axis and its words. */
const AXIS = 20;
/** The narrowest a bar is drawn, so that a stage that took almost nothing can still be pointed at. */
const LEAST = 3;

/** A time as the bars say it: to a hundredth of a ms, to a thousandth below one. */
const msOf = (ms: number) => (ms > 0 && ms < 0.01 ? ms.toFixed(3) : ms.toFixed(2));

/** What ran after the step, as a bar after it: its kind names its colour. */
export interface After {
  kind: "draw" | "sound" | "answering" | "rest";
  ms: number;
}

/** One bar of the icicle: what, how long, where it starts, how deep. */
interface Bar {
  name: string;
  ms: number;
  at: number;
  depth: number;
  /** The stage it is in ("scripts"), "step" for the whole, or what ran after the step. */
  stage: string;
  /** The script it is, for a press that opens it. */
  script: string | null;
  /** "main.luau:30", for a press that opens that line. */
  line: string | null;
  hot: boolean;
}

/**
 * The step as bars. From an engine that nests its spans, the tree it gives: the step, its
 * stages in the order they run, each script, its functions and the engine calls they made,
 * each at its line. From one that does not, the step, its stages and each script's part.
 */
export function icicle(shown: StepDetail): Bar[] {
  const spans = shown.spans ?? [];
  const slow = shown.ms > SPIKE_MS;
  if (spans.some((s) => s.parent !== undefined)) return tree(spans, shown, slow);
  const named = (name: string) => spans.find((s) => s.name === name);
  const bars: Bar[] = [
    {
      name: `step ${grouped(shown.step)}`,
      ms: shown.ms,
      at: 0,
      depth: 0,
      stage: "step",
      script: null,
      line: null,
      hot: slow,
    },
  ];
  const stages = STAGES.map(named).filter((s): s is StepSpan => !!s && s.ms > 0);
  const slowest = stages.reduce<StepSpan | null>((most, s) => (!most || s.ms > most.ms ? s : most), null);
  let at = 0;
  for (const stage of stages) {
    bars.push({
      name: stage.name,
      ms: stage.ms,
      at,
      depth: 1,
      stage: stage.name,
      script: null,
      line: null,
      hot: slow && stage === slowest,
    });
    if (stage.name === "scripts") {
      const scripts = spans.filter((s) => s.name.startsWith(SCRIPT) && s.ms > 0).sort((a, b) => b.ms - a.ms);
      let inner = at;
      for (const script of scripts) {
        const name = script.name.slice(SCRIPT.length);
        bars.push({
          name,
          ms: script.ms,
          at: inner,
          depth: 2,
          stage: "scripts",
          script: name,
          line: null,
          hot: slow && script === scripts[0],
        });
        inner += script.ms;
      }
    }
    at += stage.ms;
  }
  return bars;
}

/** The engine's tree as bars: each span under the one it ran inside, the slowest chain hot on a slow step. */
function tree(spans: StepSpan[], shown: StepDetail, slow: boolean): Bar[] {
  const top = spans.findIndex((s) => s.name === "step" && (s.parent ?? null) === null);
  if (top < 0) return [];
  const bars: Bar[] = [];
  const children = (of: number) =>
    spans
      .map((span, index) => ({ span, index }))
      .filter(({ span }) => span.parent === of && span.ms > 0)
      .sort((a, b) => (of === top ? STAGES.indexOf(a.span.name) - STAGES.indexOf(b.span.name) : b.span.ms - a.span.ms));
  const lay = (index: number, at: number, depth: number, hot: boolean, stage: string) => {
    const span = spans[index]!;
    const script = span.name.startsWith(SCRIPT) ? span.name.slice(SCRIPT.length) : null;
    // Fusion's own code, wherever it ran, is a stage of its own: what Fusion compiled, not the door's copies.
    if (isFusionSpan(span.name)) stage = "fusion";
    bars.push({
      name: index === top ? `step ${grouped(shown.step)}` : (script ?? span.name),
      ms: index === top ? shown.ms : span.ms,
      at,
      depth,
      stage,
      script,
      line: span.at ?? null,
      hot,
    });
    const under = children(index);
    const slowest = under.reduce<number | null>(
      (most, c) => (most === null || c.span.ms > spans[most]!.ms ? c.index : most),
      null,
    );
    let inner = at;
    for (const child of under) {
      lay(child.index, inner, depth + 1, hot && child.index === slowest, index === top ? child.span.name : stage);
      inner += child.span.ms;
    }
  };
  lay(top, 0, 0, slow, "step");
  return bars;
}

/** Where the pointer is over a bar, in the window's pixels. */
interface Pointed {
  bar: Bar;
  x: number;
  /** The bar's own box, and the foot of the bars, so that the words stand clear of every bar. */
  top: number;
  bottom: number;
  floor: number;
}

/** The words of a bar pointed at, placed beside the pointer within the Profiler's panel. */
function Tip({ pointed, words }: { pointed: Pointed; words: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    if (!tip) return;
    const panel = tip.closest("[data-testid='studio-profiler']")?.getBoundingClientRect();
    const [w, h] = [tip.offsetWidth, tip.offsetHeight];
    const [low, high] = panel ? [panel.left + 4, panel.right - 4] : [4, window.innerWidth - 4];
    const [roof, floor] = panel ? [panel.top + 4, panel.bottom - 4] : [4, window.innerHeight - 4];
    // Under every bar, at the pointer; else beside the pointer, in the bar's own row.
    const under = pointed.floor + 4;
    if (under + h <= floor) setAt({ left: Math.max(low, Math.min(pointed.x - 8, high - w)), top: under });
    else {
      const left = pointed.x + 14 + w <= high ? pointed.x + 14 : Math.max(low, pointed.x - 14 - w);
      setAt({ left, top: Math.max(roof, Math.min(pointed.top + (pointed.bottom - pointed.top - h) / 2, floor - h)) });
    }
  }, [pointed]);
  return (
    <div
      ref={ref}
      role="tooltip"
      className={prof.tip}
      style={at ? { left: at.left, top: at.top } : { visibility: "hidden", left: 0, top: 0 }}
    >
      {words.join(" · ")}
    </div>
  );
}

/**
 * What ran after the step, in the frame's words: the first says it is no part of the step's
 * time ("After it, and no part of its time: drawing its picture 0.10 ms"), the rest follow it.
 */
function afterWords({ kind, ms }: After, first: boolean, tx: ReturnType<typeof useTx>): string {
  const took = msOf(ms);
  const what =
    kind === "draw"
      ? tx`drawing its picture ${took} ms`
      : kind === "sound"
        ? tx`its sound ${took} ms`
        : kind === "answering"
          ? tx`answering the editor ${took} ms`
          : tx`the rest ${took} ms`;
  return first ? tx`After it, and no part of its time: ${what}` : what;
}

/**
 * The step's picture on the graphics card, as the depth frame's sixth draws it under the step:
 * its whole time, then each pass in the order it ran. Given only from an engine whose passes'
 * times add up (StepProfiler.tsx, `useCard`).
 */
export interface Card {
  ms: number;
  passes: { name: string; ms: number }[];
}

/** The card's bars under the step's, on the same axis, after a gap of half a row. */
export function cardBars(card: Card, below: number, tx: ReturnType<typeof useTx>): Bar[] {
  const whole: Bar = {
    name: tx("its frame, on the graphics card"),
    ms: card.ms,
    at: 0,
    depth: below,
    stage: "card",
    script: null,
    line: null,
    hot: false,
  };
  let at = 0;
  const passes = card.passes.map((pass): Bar => {
    const bar = {
      name: pass.name,
      ms: pass.ms,
      at,
      depth: below + 1,
      stage: "card",
      script: null,
      line: null,
      hot: false,
    };
    at += pass.ms;
    return bar;
  });
  return [whole, ...passes.filter((p) => p.ms > 0)];
}

export function Icicle({ shown, after, card = null }: { shown: StepDetail; after: After[]; card?: Card | null }) {
  const tx = useTx();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const stepBars = icicle(shown);
  const stepDepth = Math.max(...stepBars.map((b) => b.depth));
  // With its picture on the card, the step is said to be the processor's, and the card's bars
  // stand under it on one axis: the longer of the two sets it.
  const step = grouped(shown.step);
  if (card) stepBars[0] = { ...stepBars[0]!, name: tx`step ${step}, on the processor` };
  const bars = card ? [...stepBars, ...cardBars(card, stepDepth + 1, tx)] : stepBars;
  // The axis is the step's: what ran after it is said under the bars, on no scale of the step's.
  const end = card ? Math.max(shown.ms, card.ms) : shown.ms;
  const k = end > 0 ? (width - 2) / end : 0;
  const tick = end > 2 ? 1 : end > 0.8 ? 0.2 : end > 0.2 ? 0.05 : 0.01;
  const ticks: number[] = [];
  for (let v = 0; v <= end + 1e-9 && ticks.length < 40; v += tick) ticks.push(v);
  const depth = Math.max(...bars.map((b) => b.depth));
  // The card's rows start half a row lower, apart from the step's.
  const yOf = (b: Bar) => AXIS + b.depth * ROW + (b.stage === "card" ? ROW / 2 : 0);
  // As tall as its rows: the axis, then a bar a row at a pitch of ROW.
  const height = AXIS + depth * ROW + BAR + (card ? ROW / 2 : 0);
  const stagesShown = [...new Set(bars.filter((b) => b.stage !== "step" && b.stage !== "card").map((b) => b.stage))];
  const point = (b: Bar) => (e: ReactPointerEvent<SVGGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const svg = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    setPointed({ bar: b, x: e.clientX, top: box.top, bottom: box.bottom, floor: svg.bottom });
  };
  const words = (b: Bar) => {
    const took = msOf(b.ms);
    const said = [b.line ? `${b.name} · ${b.line}` : b.name, tx`${took} ms`];
    // A pass under the card's whole bar says where it ran.
    if (b.stage === "card" && b.depth > stepDepth + 1) said.push(tx("a pass on the graphics card"));
    else if (b.stage !== "step" && b.stage !== "card" && b.depth > 1) said.push(tx`in ${b.stage}`);
    return said;
  };
  return (
    <div ref={ref} className={prof.icicle}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={tx("Where the step's time went")}
          onPointerLeave={() => setPointed(null)}
        >
          <g className={prof.icicleAxis}>
            {ticks.map((v, i) => {
              const x = Math.round(v * k) + 0.5;
              return (
                <g key={v}>
                  <path d={`M${x} 12V16`} />
                  {(ticks.length < 12 || i % 2 === 0) && (
                    <text x={x + 3} y={10}>
                      {`${+v.toFixed(2)} ms`}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          {/* The thinnest last, so that a sliver drawn wider than it is stands over its neighbour. */}
          {[...bars]
            .sort((a, b) => b.ms - a.ms)
            .map((b) => {
              const x = b.at * k;
              const w = Math.max(LEAST, b.ms * k - 1);
              const y = yOf(b);
              const label = `${b.name}  ${msOf(b.ms)} ms`;
              const text = w > label.length * 6.4 + 10 ? label : w > b.name.length * 6.4 + 10 ? b.name : null;
              return (
                <g
                  key={`${b.depth}:${b.at}:${b.name}`}
                  className={prof.icicleBar}
                  data-step-part={b.stage}
                  data-depth={Math.min(b.depth, 3)}
                  data-hot={b.hot || undefined}
                  data-script={b.script ?? b.line ?? undefined}
                  data-line={b.line ?? undefined}
                  data-name={b.name}
                  onPointerEnter={point(b)}
                  onPointerMove={point(b)}
                  onClick={
                    b.line
                      ? () => void executeAction("studio.profiler.openLine", b.line)
                      : b.script
                        ? () => void executeAction("studio.profiler.openScript", b.script)
                        : undefined
                  }
                >
                  <rect x={x + 0.5} y={y + 0.5} width={w} height={BAR} rx={2} />
                  {text && (
                    <text x={x + 6} y={y + 12}>
                      {text}
                    </text>
                  )}
                </g>
              );
            })}
        </svg>
      )}
      {after.length > 0 && (
        <ul className={prof.after} data-testid="studio-profiler-after" aria-label={tx("After the step")}>
          {after.map((a, i) => (
            <li key={a.kind} data-step-part={a.kind}>
              <i aria-hidden="true" />
              {afterWords(a, i === 0, tx)}
            </li>
          ))}
        </ul>
      )}
      {stagesShown.length > 0 && (
        <ul className={prof.legend} aria-label={tx("The stages, in their colours")}>
          {stagesShown.map((stage) => (
            <li key={stage} data-step-part={stage}>
              <i aria-hidden="true" />
              {stage === "fusion" ? tx("Fusion: the scripts' own code, compiled") : stage}
            </li>
          ))}
        </ul>
      )}
      {pointed && <Tip pointed={pointed} words={words(pointed.bar)} />}
    </div>
  );
}
