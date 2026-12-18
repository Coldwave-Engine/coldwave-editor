/**
 * "The editor's own speed", over the lanes: what the editor itself does a second while it
 * runs, read from the app's one count (`selfCount.ts`), the same the speed script reads.
 * Five columns, each with its one number first: what React drew again and where, the calls
 * across the bridge, the game's pictures, the memory of the editor's processes with their
 * history, and the startup's steps. Read once a second; the costlier counts (which parts
 * were drawn and where) run only while it is open, and it says since when.
 */
import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import {
  forgetReads,
  readCount,
  sampleNow,
  seenNow,
  theCount,
  type MemorySample,
  type Phase,
  type Seen,
} from "./selfCount";
import { placeOf, type Place } from "./placeNames";
import own from "./SelfPanel.module.css";
import styles from "./Surface.module.css";

const ROWS = 4;

const n1 = (v: number) => (v >= 100 ? Math.round(v).toString() : v.toFixed(1));
const mb = (v: number) => Math.round(v).toString();

/** Reads the count once a second while open, with the costlier counts on only then. */
function useSeen(): { seen: Seen; counted: boolean } {
  const [seen, setSeen] = useState<Seen>(() => seenNow());
  const counted = theCount() !== null;
  useEffect(() => {
    const count = theCount();
    forgetReads();
    count?.watch(true);
    sampleNow();
    let ticks = 0;
    const tick = () => {
      readCount();
      if (++ticks % 2 === 0) sampleNow();
      setSeen(seenNow());
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
      count?.watch(false);
      forgetReads();
    };
  }, []);
  return { seen, counted };
}

export function SelfPanel() {
  const tx = useTx();
  const { seen, counted } = useSeen();
  const { rates } = seen;
  const slowed = seen.hidden || !seen.focused;
  const each = rates?.eachMb != null ? rates.eachMb.toFixed(2) : null;
  return (
    <div className={styles.profiler} data-testid="studio-self-panel">
      <div className={styles.profilerHead}>
        <b>{tx("The editor's own speed")}</b>
        <span className={styles.profilerQuiet}>
          {seen.watchedFor === null
            ? tx("a second, over the last five")
            : tx`a second, over the last five · parts counted since opened, ${clock(seen.watchedFor)}`}
        </span>
        {slowed && (
          <span className={own.slowed} data-testid="studio-self-slowed">
            {seen.hidden
              ? tx("Window hidden: its frames and timers are slowed, so rates and ages read low")
              : tx("Window not in front: rates and ages may read low")}
          </span>
        )}
        <span className={styles.profilerGrow} />
        <button type="button" className={styles.profilerAsk} onClick={() => void executeAction("studio.self.restart")}>
          {tx("Count again")}
        </button>
        <button type="button" className={styles.profilerAsk} onClick={() => void executeAction("studio.self.copy")}>
          {tx("Copy report")}
        </button>
        <button
          type="button"
          className={styles.profilerClose}
          title={tx("Close")}
          aria-label={tx("Close The editor's own speed")}
          onClick={() => void executeAction("studio.dock.close")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      {!counted ? (
        <p className={styles.profilerSaid}>
          {tx("Counted in the app only: this page was opened without the editor's count.")}
        </p>
      ) : (
        <div className={own.columns}>
          <section className={own.column} aria-label={tx("Redraws")}>
            <Figure
              value={rates ? n1(rates.commits) : "—"}
              unit={tx("redraws a second")}
              more={
                rates?.rendered != null && rates.blank !== null
                  ? tx`${n1(rates.blank)} drew nothing · ${Math.round(rates.rendered / Math.max(rates.commits, 0.001))} parts each`
                  : tx("parts: counted from now")
              }
              testId="studio-self-commits"
            />
            {rates && rates.blank !== null && rates.commits >= 1 && rates.blank >= rates.commits / 2 ? (
              <div className={own.plain} data-testid="studio-self-blank">
                {tx`${Math.round(rates.blank)} of ${Math.round(rates.commits)} redraws a second draw nothing`}
              </div>
            ) : (
              <div className={own.label}>{tx("Parts drawn a second, by place")}</div>
            )}
            {rates?.places.length ? (
              rates.places
                .slice(0, ROWS - 1)
                .map((p) => <Rank key={p.name} name={placeWord(p.name, tx)} code={p.name} value={n1(p.rate)} />)
            ) : (
              <span className={own.none}>{tx("nothing drawn again")}</span>
            )}
            {rates && rates.causes.length > 0 && (
              <div className={own.after} title={tx("What came just before each redraw")}>
                {tx("after")}{" "}
                {rates.causes
                  .slice(0, 3)
                  .map((c) => `${callName(c.name, tx)} ${n1(c.rate)}`)
                  .join(" · ")}
              </div>
            )}
          </section>
          <section className={own.column} aria-label={tx("Calls")}>
            <Figure
              value={rates ? n1(rates.calls) : "—"}
              unit={tx("calls a second")}
              more={rates ? tx`${n1(rates.gotKb / 1024)} MB/s in, ${n1(rates.sentKb)} KB/s out` : ""}
              testId="studio-self-calls"
            />
            <div className={own.label}>{tx("Top callers")}</div>
            {rates?.topCalls.length ? (
              rates.topCalls
                .slice(0, ROWS)
                .map((c) => (
                  <Rank
                    key={c.command}
                    name={callName(c.command, tx)}
                    value={`${n1(c.calls)}/s`}
                    more={c.gotKb >= 1 ? `${n1(c.gotKb)} KB` : undefined}
                  />
                ))
            ) : (
              <span className={own.none}>{tx("no calls")}</span>
            )}
          </section>
          <section className={own.column} aria-label={tx("Pictures")}>
            <Figure
              value={rates ? n1(rates.drawn) : "—"}
              unit={tx("pictures drawn a second")}
              more={rates ? tx`of ${n1(rates.came)} that came` : ""}
              testId="studio-self-pictures"
            />
            <Fact
              name={tx("age")}
              value={seen.age ? tx`${n1(seen.age.median)} ms, slowest ${n1(seen.age.p95)}` : "—"}
              slow={!!seen.age && seen.age.median > 50}
            />
            <Fact name={tx("each")} value={each !== null ? tx`${each} MB, ${n1(rates!.pictureMb)} MB/s` : "—"} />
            <Fact
              name={tx("long tasks")}
              value={
                seen.longTasks.count > 0
                  ? tx`${seen.longTasks.count}, longest ${Math.round(seen.longTasks.worst)} ms`
                  : tx("none")
              }
              slow={seen.longTasks.count > 0}
            />
          </section>
          <section className={own.column} aria-label={tx("Memory")}>
            <MemoryColumn samples={seen.memory} />
          </section>
        </div>
      )}
      {counted && <StartupLine phases={seen.startup} />}
    </div>
  );
}

function clock(seconds: number): string {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function callName(command: string, tx: ReturnType<typeof useTx>): string {
  if (command === "plugin:__TAURI_CHANNEL__|fetch") return tx("pictures (channel)");
  if (command === "other") return tx("other");
  return command;
}

function Figure({ value, unit, more, testId }: { value: string; unit: string; more: string; testId: string }) {
  return (
    <div className={own.figure} data-testid={testId}>
      <span className={own.big}>{value}</span>
      <span className={own.unit}>{unit}</span>
      <span className={own.more}>{more}</span>
    </div>
  );
}

/** A place on the page as a person knows it, from its test id or its part's label (placeNames.ts); null when none fits. */
function placeWord(code: string, tx: ReturnType<typeof useTx>): string | null {
  if (code.startsWith("(nothing drawn)")) return tx("draws nothing");
  const words: Record<Place, string> = {
    view: tx("the game's view"),
    timeline: tx("the timeline"),
    things: tx("the Things list"),
    inspector: tx("the Inspector"),
    foot: tx("the foot of the window"),
    card: tx("the game's card"),
  };
  const place = placeOf(code);
  return place ? words[place] : null;
}

function Rank({ name, code, value, more }: { name: string | null; code?: string; value: string; more?: string }) {
  return (
    <div className={own.rank} title={code ?? name ?? ""}>
      <span className={own.name}>
        {name ?? code}
        {name && code && <span className={own.code}> {code.replace(/^\(nothing drawn\) ?/, "")}</span>}
      </span>
      {more && <span className={own.quiet}>{more}</span>}
      <span>{value}</span>
    </div>
  );
}

function Fact({ name, value, slow }: { name: string; value: string; slow?: boolean }) {
  return (
    <div className={own.fact}>
      <span>{name}</span>
      <span data-slow={slow ? "" : undefined}>{value}</span>
    </div>
  );
}

type Key = "app" | "page" | "engine";

/** A small line of one process's memory over the samples kept. */
function Spark({ samples, of }: { samples: readonly MemorySample[]; of: Key }) {
  const values = samples.flatMap((s) => (s[of] === null ? [] : [s[of]!]));
  if (values.length < 2) return <svg className={own.spark} aria-hidden="true" />;
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const span = Math.max(hi - lo, hi * 0.02, 1);
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * 60).toFixed(1)},${(15 - ((v - lo) / span) * 14).toFixed(1)}`)
    .join(" ");
  return (
    <svg className={own.spark} viewBox="0 0 60 16" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

function MemoryColumn({ samples }: { samples: readonly MemorySample[] }) {
  const tx = useTx();
  const last = samples.at(-1);
  const first = samples[0];
  const total = last ? (last.app ?? 0) + (last.page ?? 0) + (last.engine ?? 0) : null;
  const minutes = last && first ? (last.at - first.at) / 60000 : 0;
  const names: Record<Key, string> = { app: tx("app"), page: tx("page"), engine: tx("engine") };
  return (
    <>
      <Figure
        value={total === null ? "—" : mb(total)}
        unit={tx("MB in all")}
        more={minutes >= 1 ? tx`over the last ${Math.round(minutes)} min` : tx("a sample a minute, more while open")}
        testId="studio-self-memory"
      />
      {last &&
        (["app", "page", "engine"] as const).map((key) => {
          if (last[key] === null) return null;
          const grew = first?.[key] != null ? last[key]! - first[key]! : 0;
          // Growth is what to watch: a minute's once two minutes are sampled, else since opening.
          const said =
            minutes >= 2
              ? `${grew >= 0 ? "+" : ""}${n1(grew / minutes)}/min`
              : minutes > 0
                ? `${grew >= 0 ? "+" : ""}${mb(grew)}`
                : "";
          return (
            <div key={key} className={own.memory}>
              <span>{names[key]}</span>
              <Spark samples={samples} of={key} />
              <span className={own.mono}>{mb(last[key]!)}</span>
              <span className={own.quiet} data-slow={grew > 50 ? "" : undefined}>
                {said}
              </span>
            </div>
          );
        })}
      {!last && <span className={own.none}>{tx("Asked of the app")}</span>}
    </>
  );
}

/** The startup's steps on one line, from the app's start: what the window waited for. */
function StartupLine({ phases }: { phases: Phase[] }) {
  const tx = useTx();
  const names: Record<string, string> = {
    "process to main": tx("the app loaded"),
    "backend set up": tx("its backend set up"),
    "page began": tx("the page began"),
    "first call": tx("the page's first call"),
    "engine found and checked": tx("the engine found and checked"),
    "first commit": tx("the page first drawn"),
    "start screen": tx("the start screen"),
    "game's first picture": tx("the game's first picture"),
  };
  const said = [...phases]
    .sort((a, b) => a.at! - b.at!)
    .map((p) => `${names[p.name] ?? p.name} ${seconds(p.at!)}`)
    .join(" · ");
  return (
    <div className={own.startup} data-testid="studio-self-startup" title={said}>
      <span>{tx("Startup, from the app's start")}</span>
      <span className={own.phases}>{said || tx("Asked of the app")}</span>
    </div>
  );
}

const seconds = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
