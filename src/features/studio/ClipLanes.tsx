/**
 * The Animation layout's lanes of the timeline (rest frame 5): which clip the followed thing
 * plays, stretch by stretch of the run, as the engine reads its `Clip.name` step by step
 * (`world.series`, the run played again aside), the picked clip's stretches in full ink; and
 * a lane for each event the picture's clips declare, a tick at each step one was sent
 * (`events.since`, as far as the game was played here). A press on a stretch picks its clip;
 * a press on a tick goes to its step.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useArrangement } from "./arrangement";
import { followed, pickedClip, readRun, shownClips, useClips } from "./clipStore";
import { share, type Span } from "./span";
import { useStudio } from "./store";
import { clock, grouped } from "./time";
import own from "./Clips.module.css";
import styles from "./Surface.module.css";

/** The run is read again at most this often while the game plays. */
const READ_MS = 300;
/** A stretch this wide has room for its clip's name. */
const NAMED_FROM = 34;

/** The width of a track, as it is laid out. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const at = ref.current;
    if (!at) return;
    const read = () => setWidth(at.clientWidth);
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watcher?.observe(at);
    read();
    return () => watcher?.disconnect();
  }, []);
  return [ref, width] as const;
}

export function ClipLanes({ span }: { span: Span }) {
  const tx = useTx();
  const written = useClips((s) => s.written);
  const sheet = useClips((s) => s.sheet);
  const picked = useClips((s) => s.picked);
  const players = useClips((s) => s.players);
  const stretches = useClips((s) => s.stretches);
  const of = useClips((s) => s.stretchesOf);
  const sent = useClips((s) => s.sent);
  const problem = useClips((s) => s.seriesProblem);
  const selection = useStudio((s) => s.selection);
  const step = useStudio((s) => s.step);
  const info = useStudio((s) => s.info);
  const clips = shownClips({ written, sheet });
  const player = followed(players, selection, picked, clips);
  // A lane for each event the picked clip's frames send, and the one it sends at its end.
  const shown = clips.find((c) => c.name === picked) ?? null;
  const names = [...new Set([...(shown?.events ?? []).map((e) => e.name), ...(shown?.end ? [shown.end] : [])])];
  const [track, width] = useWidth();
  const key = names.join("\n");
  const last = useRef(0);
  // Read when the lanes show, when the thing or the stretch changes, and as the game steps.
  useEffect(() => {
    if (!player) return;
    const wait = Math.max(0, last.current + READ_MS - Date.now());
    const timer = setTimeout(() => {
      last.current = Date.now();
      void readRun(player.id, span.from, span.to, key ? key.split("\n") : []);
    }, wait);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player?.id, span.from, span.to, key, step, info]);
  const x = (at: number) => share(span, at) * width;
  const who = player ? (player.name ?? player.id) : null;
  const mine = player && of === player.id ? stretches : null;
  return (
    <>
      <div className={styles.row} data-row="clip" role="group" aria-label={who ? tx`${who} · clip` : tx("Clip")}>
        <span className={styles.rowName}>{who ? tx`${who} · clip` : tx("Clip")}</span>
        <div ref={track} className={styles.track}>
          {!player ? (
            <span className={styles.laneSaid}>{tx("No thing in the game plays a clip of this picture")}</span>
          ) : problem ? (
            <span className={styles.laneSaid}>{problem}</span>
          ) : (
            width > 0 &&
            (mine ?? [])
              .filter((s) => s.clip !== null && s.to >= span.from && s.from <= span.to)
              .map((s) => {
                const left = x(Math.max(s.from, span.from));
                const wide = Math.max(1, x(Math.min(s.to + 1, span.to)) - left - 1);
                const says = `${s.clip} · ${clock(s.from)} · ${tx`step ${grouped(s.from)}`}`;
                return (
                  <button
                    key={s.from}
                    type="button"
                    className={own.stretch}
                    data-stretch={s.clip}
                    data-from={s.from}
                    data-on={s.clip === picked || undefined}
                    style={{ left: Math.round(left) + 0.5, width: wide }}
                    title={says}
                    aria-label={says}
                    onClick={(e) => {
                      e.stopPropagation();
                      void executeAction("studio.clip.pick", s.clip);
                    }}
                  >
                    {wide > NAMED_FROM ? s.clip : null}
                  </button>
                );
              })
          )}
        </div>
      </div>
      {names.map((name) => (
        <div key={name} className={styles.row} data-row="clip-event" role="group" aria-label={name}>
          <span className={styles.rowName}>{name}</span>
          <div className={styles.track}>
            {width > 0 &&
              sent
                .filter((e) => e.name === name && e.step >= span.from && e.step <= span.to && e.step <= step)
                .map((e, i) => {
                  const says = `${clock(e.step)} · ${tx`step ${grouped(e.step)}`}\n${name}`;
                  return (
                    <button
                      key={`${e.step}:${i}`}
                      type="button"
                      className={own.sentTick}
                      data-step={e.step}
                      style={{ left: Math.round(x(e.step)) }}
                      title={says}
                      aria-label={says.replace("\n", ": ")}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void executeAction("studio.game.seek", e.step);
                      }}
                    />
                  );
                })}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * The dock line in the Animation layout: the picked clip, where it is written, and who plays
 * it at the step on the rail. Null in another layout, or with no clip picked.
 */
export function useClipSay(): { what: ReactNode; kind: string; rest?: ReactNode } | null {
  const tx = useTx();
  const shown = useArrangement((s) => s.arrangement === "animation");
  const clip = useClips(pickedClip);
  const file = useClips((s) => s.file);
  const players = useClips((s) => s.players);
  const step = useStudio((s) => s.step);
  if (!shown || !clip) return null;
  const who = (players ?? []).filter((p) => p.clip === clip.name).map((p) => p.name ?? p.id);
  const at = grouped(step);
  return {
    what: null,
    kind: "",
    rest: (
      <span className={own.say} data-testid="studio-clip-say">
        <b>{clip.name}</b>
        {` · ${file}:${clip.line} · `}
        {who.length === 0
          ? tx`nothing plays it at step ${at}`
          : who.length === 1
            ? tx`${who[0]!} plays it at step ${at}`
            : tx`${who.length} things play it at step ${at}`}
      </span>
    ),
  };
}
