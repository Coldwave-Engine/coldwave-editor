/**
 * The Profiler's Frames: the frames the engine kept, as its profiler measured them. On the
 * left a strip of the frames kept (each column a stretch: its median frame, the graphics
 * card's part of it, and its longest), the display's budget across it and the spikes caught
 * over it; a press on a spike puts the game at the step its frame drew, which plays again
 * exactly. Under it the spike's cause in the engine's words, then the engine's summary, the
 * last picture's work, and the places the flame graph and the comparison of two runs take
 * when the engine gives them. On the right where a frame's time goes: the processor against
 * the graphics card, and each pass on the card. An engine with no profiler says so.
 */
import clsx from "clsx";
import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import {
  forgetFrameProfile,
  readFrameProfile,
  readStepNote,
  useFrameProfile,
  useProfilerMode,
  type Bound,
  type FrameProfile,
  type FrameStretch,
  type FrameWindow,
  type PassTime,
  type ProfilerMode,
  type Spike,
} from "./frameProfile";
import { ProfilerAsk } from "./profilerAsk";
import { OptimizeLevers } from "./OptimizeLevers";
import { useStudio } from "./store";
import { grouped } from "./time";
import own from "./FrameProfiler.module.css";
import styles from "./Surface.module.css";

type Tx = ReturnType<typeof useTx>;
/** The budget a frame has when the engine names no refresh: sixty a second. */
const REFRESH_MS = 1000 / 60;
/** While the game plays, the frames kept are read again this often. */
const READ_MS = 2000;
const ms1 = (n: number) => n.toFixed(1);
const ms2 = (n: number) => n.toFixed(2);

/** The Profiler's two views, in its head. */
export function ProfilerModes() {
  const tx = useTx();
  const mode = useProfilerMode((s) => s.mode);
  return (
    <span className={own.seg} role="group" aria-label={tx("What the Profiler shows")}>
      <button type="button" aria-pressed={mode === "step"} onClick={() => void executeAction("studio.profiler.steps")}>
        {tx("Step")}
      </button>
      <button
        type="button"
        aria-pressed={mode === "frames"}
        onClick={() => void executeAction("studio.profiler.frames")}
      >
        {tx("Frames")}
      </button>
      <button type="button" aria-pressed={mode === "flame"} onClick={() => void executeAction("studio.profiler.flame")}>
        {tx("Flame")}
      </button>
    </span>
  );
}

function boundWords(bound: Bound, tx: Tx): string {
  switch (bound) {
    case "cpu":
      return tx("held by the processor");
    case "gpu":
      return tx("held by the graphics card");
    case "present":
      return tx("held by the display's refresh");
  }
}

function causeWords(cause: string, tx: Tx): string {
  switch (cause) {
    case "game_work":
      return tx("the game did more");
    case "gpu":
      return tx("the graphics card took longer");
    case "one_off":
      return tx("something that does not run every frame");
    case "cpu":
      return tx("the processor was slower at the same work");
    case "present":
      return tx("the display skipped a refresh");
    default:
      return tx("nothing measured grew: outside the game");
  }
}

/** Reads the frames kept when the view opens, after the game moves while paused, and every two seconds while it plays. */
function useFramesRead() {
  const playing = useStudio((s) => s.playing);
  const step = useStudio((s) => s.step);
  const project = useStudio((s) => s.project);
  // Another game's frames are not shown while this one's are read.
  useEffect(() => forgetFrameProfile, [project]);
  useEffect(() => {
    if (playing) return;
    void readFrameProfile();
  }, [playing, step, project]);
  useEffect(() => {
    if (!playing) return;
    void readFrameProfile();
    const timer = setInterval(() => void readFrameProfile(), READ_MS);
    return () => clearInterval(timer);
  }, [playing]);
}

export function FrameProfiler() {
  const tx = useTx();
  useFramesRead();
  const engine = useFrameProfile((s) => s.engine);
  const profile = useFrameProfile((s) => s.profile);
  const problem = useFrameProfile((s) => s.problem);
  const summary = profile?.summary;
  const from = summary ? grouped(summary.from) : "";
  const to = summary ? grouped(summary.to) : "";
  const median = summary?.medianMs != null ? ms1(summary.medianMs) : null;
  const p99 = summary?.p99Ms != null ? ms1(summary.p99Ms) : null;
  const spikes = profile?.spikes.length ?? 0;
  return (
    <div className={styles.profiler} data-testid="studio-frames">
      <div className={styles.profilerHead}>
        <ProfilerModes />
        {summary && summary.frames > 0 ? (
          <>
            <b data-testid="studio-frames-range">{tx`Frames ${from}–${to}`}</b>
            {median && p99 && (
              <span className={styles.profilerMono} data-keep="">
                {tx`median ${median} ms · p99 ${p99} ms`}
              </span>
            )}
            {summary.bound && (
              <span className={own.bound} data-bound={summary.bound} data-testid="studio-frames-bound">
                {boundWords(summary.bound, tx)}
              </span>
            )}
            {summary.busy && <Busy busy={summary.busy} load={summary.load} />}
          </>
        ) : null}
        <span className={styles.profilerGrow} />
        {profile && (
          <span className={styles.profilerQuiet}>{spikes === 1 ? tx("1 spike kept") : tx`${spikes} spikes kept`}</span>
        )}
        <button
          type="button"
          className={styles.profilerClose}
          title={tx("Close")}
          aria-label={tx("Close the Profiler")}
          onClick={() => void executeAction("studio.profiler.close")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      {engine === "older" ? (
        <div className={own.older} data-testid="studio-frames-older">
          <p className={styles.profilerSaid}>
            {tx(
              "This engine does not time its frames: the frame times, each pass on the graphics card, the spikes and their causes come with a newer engine. The Step view has what this one measures.",
            )}
          </p>
        </div>
      ) : !profile || !summary ? (
        <div className={own.older}>
          <p className={styles.profilerSaid}>{problem ?? tx("Reading the frames the engine kept.")}</p>
        </div>
      ) : summary.frames === 0 ? (
        <div className={own.older}>
          <p className={styles.profilerSaid}>
            {profile.why ??
              tx("No frame has been drawn yet: play the game, and the frames it draws are measured here.")}
          </p>
        </div>
      ) : (
        <div className={styles.profilerBody}>
          <div className={styles.profilerLeft}>
            {/* The engine's summary first: what holds the frame back, at a glance. */}
            <Summary text={summary.text} />
            <Strip profile={profile} />
            <Picked profile={profile} />
            <Counts profile={profile} />
          </div>
          <div className={styles.profilerRight}>
            <Split profile={profile} />
            <Passes passes={profile.passes} unavailable={summary.gpuUnavailable} overlapped={summary.gpuOverlapped} />
            <OptimizeLevers />
          </div>
        </div>
      )}
    </div>
  );
}

/** The frames kept as columns of stretches, the budget across them and the spikes over them. */
function Strip({ profile }: { profile: FrameProfile }) {
  const tx = useTx();
  const { stretches, spikes, summary } = profile;
  const picked = useFrameProfile((s) => s.picked);
  if (!stretches.length) return null;
  const first = stretches[0]!.from;
  const last = stretches.at(-1)!.to;
  const budget = summary.periodMs ?? REFRESH_MS;
  // The scale: twice the budget, or the longest median; a longer frame is cut at the top and says so.
  const top = Math.max(budget * 2, ...stretches.map((s) => s.medianMs)) * 1.05;
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const at = (frame: number) => `${((frame - first) / Math.max(1, last - first)) * 100}%`;
  const kept = spikes.filter((s) => s.frame >= first && s.frame <= last);
  const budgetMs = ms1(budget);
  const frames = grouped(last - first + 1);
  return (
    <div className={own.strip}>
      <div className={own.stripHead}>
        <span className={styles.profilerQuiet}>{tx`The last ${frames} frames`}</span>
        <span className={own.key} aria-hidden="true">
          <i data-part="cpu" /> {tx("processor")} <i data-part="gpu" /> {tx("graphics card")} <i data-part="max" />{" "}
          {tx("longest")}
        </span>
      </div>
      <div className={own.marks} aria-label={tx("The spikes caught")} role="group">
        {kept.map((spike) => (
          <SpikeMark key={spike.frame} spike={spike} left={at(spike.frame)} on={picked === spike.frame} />
        ))}
      </div>
      <div className={own.columns} data-testid="studio-frames-strip">
        {stretches.map((s) => (
          <Column key={s.from} stretch={s} pct={pct} top={top} />
        ))}
        <i className={own.budget} style={{ bottom: pct(budget) }} />
        <b className={own.budgetWords} style={{ bottom: pct(budget) }}>
          {tx`${budgetMs} ms`}
        </b>
      </div>
    </div>
  );
}

function Column({ stretch, pct, top }: { stretch: FrameStretch; pct: (v: number) => string; top: number }) {
  const tx = useTx();
  const from = grouped(stretch.from);
  const to = grouped(stretch.to);
  const median = ms1(stretch.medianMs);
  const longest = ms1(stretch.maxMs);
  return (
    <span className={own.column} title={tx`Frames ${from}–${to}: median ${median} ms, longest ${longest} ms`}>
      <span className={own.max} style={{ height: pct(stretch.maxMs) }} data-cut={stretch.maxMs > top || undefined} />
      <span className={own.median} style={{ height: pct(stretch.medianMs) }}>
        {stretch.gpuMs !== null && (
          <span className={own.gpu} style={{ height: `${Math.min(100, (stretch.gpuMs / stretch.medianMs) * 100)}%` }} />
        )}
      </span>
    </span>
  );
}

function SpikeMark({ spike, left, on }: { spike: Spike; left: string; on: boolean }) {
  const tx = useTx();
  const took = ms1(spike.totalMs);
  const frame = grouped(spike.frame);
  const label =
    spike.step === null
      ? tx`Spike at frame ${frame}: ${took} ms`
      : (() => {
          const step = grouped(spike.step);
          return tx`Go to step ${step}, whose frame took ${took} ms`;
        })();
  return (
    <button
      type="button"
      className={own.mark}
      style={{ left }}
      data-on={on || undefined}
      data-missed={spike.missed > 0 || undefined}
      aria-label={label}
      title={label}
      onClick={() => {
        useFrameProfile.setState({ picked: spike.frame });
        if (spike.step !== null) void executeAction("studio.game.seek", spike.step);
      }}
    >
      <svg viewBox="0 0 8 6" aria-hidden="true">
        <path d="M0 0h8L4 6z" />
      </svg>
    </button>
  );
}

/** The spike picked, else the worst: its frame, its step, its time and its cause. */
function Picked({ profile }: { profile: FrameProfile }) {
  const tx = useTx();
  const picked = useFrameProfile((s) => s.picked);
  const spike = profile.spikes.find((s) => s.frame === picked) ?? profile.spikes[0];
  if (!spike) return <p className={styles.profilerNote}>{tx("No spike caught in the frames kept.")}</p>;
  const frame = grouped(spike.frame);
  const took = ms1(spike.totalMs);
  const cause = causeWords(spike.cause, tx);
  const step = spike.step === null ? null : grouped(spike.step);
  return (
    <>
      <p className={own.picked} data-testid="studio-frames-spike">
        <span data-slow="">{tx`Frame ${frame}: ${took} ms`}</span>
        {" · "}
        <span>{cause}</span>
        {/* The worst spike's words are the summary's already; another one pressed says its own. */}
        {spike.why && spike !== profile.spikes[0] && <span className={styles.profilerQuiet}> {spike.why}</span>}{" "}
        {step !== null && (
          <button
            type="button"
            className={styles.profilerAsk}
            onClick={() => void executeAction("studio.game.seek", spike.step)}
          >
            {tx`Go to step ${step}`}
          </button>
        )}{" "}
        <ProfilerAsk
          label={tx`Ask the agent about frame ${frame}`}
          ask={() => ({
            about: `Why did frame ${spike.frame} take ${took} ms against a ${spike.medianMs ?? "?"} ms median, and how can it be made faster?`,
            step: spike.step,
            at: spike.spans.find((part) => part.at)?.at ?? null,
            answers: [
              { asked: "profile.spikes record of this spike", answer: spike.record },
              { asked: "profile.summary text", answer: profile.summary.text },
            ],
          })}
        />
      </p>
      <SpikeParts spike={spike} />
    </>
  );
}

/** A spike's longest spans, each against its median, a script's opening its line; and what its step's own record says. */
function SpikeParts({ spike }: { spike: Spike }) {
  const tx = useTx();
  const note = useStepNote(spike.step);
  if (!spike.spans.length && !note) return null;
  return (
    <p className={own.parts} data-testid="studio-frames-spike-parts">
      {spike.spans.map((part) => {
        const took = ms1(part.ms);
        const median = part.medianMs === null ? null : ms1(part.medianMs);
        const words = median === null ? tx`${part.name} ${took} ms` : tx`${part.name} ${took} ms against ${median}`;
        return part.at ? (
          <button
            key={part.name}
            type="button"
            className={styles.profilerAsk}
            onClick={() => void executeAction("studio.profiler.openLine", part.at)}
          >
            {words}
          </button>
        ) : (
          <span key={part.name}>{words}</span>
        );
      })}
      {note && <span className={styles.profilerQuiet}>{note}</span>}
    </p>
  );
}

/** What a step's own record says of its time, read when a spike's step is looked at. */
function useStepNote(step: number | null): string | null {
  const [note, setNote] = useState<{ step: number; note: string | null } | null>(null);
  useEffect(() => {
    if (step === null) return;
    let live = true;
    void readStepNote(step).then((said) => live && setNote({ step, note: said }));
    return () => {
      live = false;
    };
  }, [step]);
  return note && note.step === step ? note.note : null;
}

/** The engine's summary: its first two lines, and the whole of it on a press. */
function Summary({ text }: { text: string }) {
  const tx = useTx();
  const [whole, setWhole] = useState(false);
  return (
    <>
      <p
        className={clsx(styles.profilerSentence, own.summary)}
        data-whole={whole || undefined}
        data-testid="studio-frames-summary"
        title={whole ? undefined : text}
      >
        {text}
      </p>
      <button type="button" className={clsx(styles.profilerAsk, own.whole)} onClick={() => setWhole(!whole)}>
        {whole ? tx("Less of the summary") : tx("The whole summary")}
      </button>
    </>
  );
}

/** The engine's word that the machine was busy as it measured, beside the numbers it may have slowed. */
function Busy({ busy, load }: { busy: string; load: { average: number; cores: number } | null }) {
  const tx = useTx();
  const average = load ? load.average.toFixed(1) : null;
  return (
    <span className={own.busy} title={busy} data-testid="studio-frames-busy">
      {load ? tx`busy machine: load ${average} on ${load.cores}` : tx("busy machine")}
    </span>
  );
}

function megabytes(bytes: number): string {
  return (bytes / 1_000_000).toFixed(1);
}

/** The last picture's work, as the engine counted it. */
function Counts({ profile }: { profile: FrameProfile }) {
  const tx = useTx();
  const { draws, triangles, lightsUsed, lightsLeftOut, gpuBytes } = profile.counters;
  const said: string[] = [];
  if (draws !== null) said.push(draws === 1 ? tx("1 draw") : tx`${draws} draws`);
  if (triangles !== null) {
    const count = grouped(triangles);
    said.push(tx`${count} triangles`);
  }
  if (lightsUsed !== null) said.push(lightsUsed === 1 ? tx("1 light") : tx`${lightsUsed} lights`);
  if (lightsLeftOut !== null && lightsLeftOut > 0) said.push(tx`${lightsLeftOut} left out`);
  if (gpuBytes !== null) {
    const size = megabytes(gpuBytes);
    said.push(tx`${size} MB asked of the card`);
  }
  if (!said.length) return null;
  return (
    <p className={own.counts} data-testid="studio-frames-counts">
      <span className={styles.profilerQuiet}>{tx("The last picture:")}</span> {said.join(" · ")}
    </p>
  );
}

function msWords(value: number, tx: Tx): string {
  const took = ms2(value);
  return tx`${took} ms`;
}

/** The processor's and the graphics card's part of the median frame, on the budget's scale. */
function Split({ profile }: { profile: FrameProfile }) {
  const tx = useTx();
  const { cpuMs, gpuMs, presentMs, periodMs } = profile.summary;
  const budget = periodMs ?? REFRESH_MS;
  const scale = Math.max(budget, cpuMs ?? 0, gpuMs ?? 0, presentMs ?? 0) * 1.1;
  const rows: [string, string, number | null][] = [
    ["cpu", tx("processor"), cpuMs],
    ["gpu", tx("graphics card"), gpuMs],
  ];
  if (presentMs !== null) rows.push(["present", tx("to the display"), presentMs]);
  const drawn = profile.summary.window;
  return (
    <>
      <div className={styles.profilerQuiet}>{tx("The median frame")}</div>
      <div className={own.split} data-testid="studio-frames-split">
        {rows.map(([part, name, value]) => (
          <div key={part} className={own.splitRow}>
            <span>{name}</span>
            <span className={own.track}>
              {value !== null && <span data-part={part} style={{ width: `${(value / scale) * 100}%` }} />}
              <i style={{ left: `${(budget / scale) * 100}%` }} />
            </span>
            <span className={own.ms}>{value === null ? "—" : msWords(value, tx)}</span>
          </div>
        ))}
      </div>
      {drawn && <WindowSaid drawn={drawn} />}
    </>
  );
}

/**
 * The window the frames were drawn into, as the engine says it: a frame's time is of this many
 * pixels ("1,920 × 1,080 pixels: 960 × 540 points at 2×"), and whether it waited for the display.
 */
function WindowSaid({ drawn }: { drawn: FrameWindow }) {
  const tx = useTx();
  const [pw, ph] = drawn.pixels.map(grouped);
  const [w, h] = drawn.points.map(grouped);
  const scale = +drawn.scale.toFixed(2);
  return (
    <p className={styles.profilerNote} data-testid="studio-frames-window">
      {tx`${pw} × ${ph} pixels: ${w} × ${h} points at ${scale}×`}
      {!drawn.vsync && <> · {tx("not waiting for the display")}</>}
    </p>
  );
}

/** Each pass on the graphics card: its median there and its draws, in the order the passes run. */
function Passes({
  passes,
  unavailable,
  overlapped,
}: {
  passes: PassTime[];
  unavailable: string | null;
  overlapped: boolean | null;
}) {
  const tx = useTx();
  if (!passes.length) return null;
  const longest = Math.max(...passes.map((p) => p.gpuMs ?? 0), 0.001);
  return (
    <>
      <div className={own.passesHead}>{tx("Each pass on the graphics card")}</div>
      {unavailable && <p className={styles.profilerNote}>{unavailable}</p>}
      {overlapped && (
        <p className={styles.profilerNote} data-testid="studio-frames-overlapped">
          {tx(
            "On this card a pass begins before the ones before it end: each pass's time is what it added after them.",
          )}
        </p>
      )}
      <div className={own.passes} role="table" aria-label={tx("Each pass on the graphics card")}>
        <div className={`${own.pass} ${own.passHead}`} role="row">
          <span role="columnheader">{tx("pass")}</span>
          <span role="columnheader" />
          <span role="columnheader">{tx("ms")}</span>
          <span role="columnheader">{tx("draws")}</span>
        </div>
        {passes.map((pass) => (
          <div key={pass.name} className={own.pass} role="row">
            <span role="cell">{pass.name}</span>
            <span role="cell" className={own.track}>
              {pass.gpuMs !== null && <span data-part="gpu" style={{ width: `${(pass.gpuMs / longest) * 100}%` }} />}
            </span>
            <span role="cell" className={own.ms}>
              {pass.gpuMs === null ? "—" : ms2(pass.gpuMs)}
            </span>
            <span role="cell" className={own.draws}>
              {pass.draws ?? "—"}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/** The Profiler's view now: the step on the rail, the frames kept, or the flame of the steps. */
export function useProfilerShows(): ProfilerMode {
  return useProfilerMode((s) => s.mode);
}
