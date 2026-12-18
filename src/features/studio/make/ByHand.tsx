/**
 * Make by hand (Gen frame 13): each kind's ways in (choose a file or drop one anywhere, draw it
 * here, record a sound from the microphone), and what came in, kept, as it came. With no
 * connection at all this is Make: nothing is greyed and nothing offers a service.
 */
import { type CSSProperties, type DragEvent, useEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { txPart, useTx } from "@/platform/i18n";
import { cameFrom } from "../library";
import { MAKE_KINDS, useMake } from "./makeStore";
import { fileKindOf } from "./makeKinds";
import { FIRST_INKS, frameGroups, handWays } from "./handModel";
import { type Came, takeBytes, useHand } from "./handStore";
import styles from "./ByHand.module.css";

/** How a file came that is said as it is: made or dropped in this window. */
const HERE = new Set(["drawn here", "recorded here", "dropped here"]);

/** What the ways of a kind are, in a line after its name (Gen frame 13). */
const WAYS_SAID: Record<string, string> = {
  draw: "bring one in, draw one, or slice what you have",
  record: "bring one in, or record one",
  file: "bring one in",
};

/** The ways in for the kind Make is on: a line, then a row of buttons. `quiet`: under the connections. */
export function HandWays({ quiet = false }: { quiet?: boolean }) {
  const tx = useTx();
  const kind = useMake((s) => s.kind);
  const recording = useHand((s) => s.recording);
  const ways = handWays(kind);
  const plural = MAKE_KINDS.find(([k]) => k === kind)?.[1] ?? "";
  const said = tx(WAYS_SAID[ways[1] ?? "file"]!);
  return (
    <div className={styles.ways} role="group" aria-label={tx("By hand")} data-quiet={quiet || undefined}>
      <p className={styles.small}>{quiet ? tx("Or by hand") : tx`${txPart(plural)} · ${said}`}</p>
      <div className={styles.row}>
        <button type="button" onClick={() => void executeAction("studio.make.hand.choose")}>
          {tx("Choose a file…")}
        </button>
        {ways.includes("draw") && (
          <button type="button" onClick={() => void executeAction("studio.make.hand.draw")}>
            {tx("Draw it here")}
          </button>
        )}
        {ways.includes("record") && (
          <button
            type="button"
            aria-pressed={recording}
            data-recording={recording || undefined}
            onClick={() => void executeAction("studio.make.hand.record")}
          >
            {recording ? tx("Stop recording") : tx("Record from the microphone")}
          </button>
        )}
        <span className={styles.quiet}>{tx("or drop a file anywhere on the window")}</span>
      </div>
    </div>
  );
}

/** Make with no connection for this kind, or what came in by hand: the pane right of the kinds. */
export function HandPane() {
  const tx = useTx();
  const { came, drawing, problem } = useHand();
  const needsEngine = useMake((s) => fileKindOf(s.kind) === null);
  if (needsEngine)
    return (
      <div className={styles.pane} data-testid="make-by-hand">
        <p className={styles.small} data-testid="make-needs-engine">
          {tx("Poses and styles · this engine has no pose or style files yet, so there is nothing to make them into.")}
        </p>
      </div>
    );
  return (
    <div className={styles.pane} data-testid="make-by-hand">
      {!drawing && <HandWays />}
      {drawing && <Drawing cell={drawing.cell} count={drawing.count} />}
      {came && !drawing && <CameIn came={came} />}
      {problem && <p className={styles.problem}>{problem}</p>}
    </div>
  );
}

/** A sheet's cells side by side, each its own tile, cut from the picture as the gaps cut it. */
function Cells({ came }: { came: Came }) {
  const [w, h] = came.size ?? [0, 0];
  const tall = Math.max(...came.cells.map((c) => c.h), 1);
  const zoom = Math.max(1, Math.min(6, Math.floor(48 / tall)));
  return (
    <div className={styles.strip} data-testid="make-hand-picture">
      {came.cells.map((c) => (
        <span
          key={`${c.x},${c.y}`}
          className={styles.tile}
          style={{
            width: c.w * zoom,
            height: c.h * zoom,
            backgroundImage: `url("${came.url}")`,
            backgroundSize: `${w * zoom}px ${h * zoom}px`,
            backgroundPosition: `${-c.x * zoom}px ${-c.y * zoom}px`,
          }}
        />
      ))}
    </div>
  );
}

/**
 * What came in, kept: its cells side by side, how the gaps cut them, its frames' names, its
 * colours against the game's, where it came from. The line under the browser says it came in,
 * with the Undo of the step that took it in, as it does for Bring in.
 */
function CameIn({ came }: { came: Came }) {
  const tx = useTx();
  const kind = useMake((s) => fileKindOf(s.kind));
  const frames = useHand((s) => s.frames);
  const cells = came.cells.length;
  const groups = frameGroups(frames, cells);
  const [w, h] = came.size ?? [0, 0];
  const zoom = w && h ? Math.max(1, Math.min(6, Math.floor(Math.min(480 / w, 120 / h)))) : 1;
  const ours = came.colours?.ours ?? 0;
  const of = came.colours?.all.length ?? 0;
  const seconds = came.sound?.seconds.toFixed(2);
  const peak = Math.round((came.sound?.peak ?? 0) * 100);
  const trimmed = came.sound?.trimmed.toFixed(2);
  const [cw, ch] = came.cell ?? [0, 0];
  const place = came.from ? cameFrom(came.from) : HERE.has(came.made) ? tx(came.made) : came.made;
  return (
    <div className={styles.came} role="group" aria-label={tx("What came in")}>
      {came.url && cells > 0 && <Cells came={came} />}
      {came.url && cells === 0 && kind !== "sound" && (
        <img className={styles.whole} src={came.url} alt={came.name} width={w * zoom} height={h * zoom} />
      )}
      {kind === "sound" && came.url && <Hear url={came.url} />}
      <dl className={styles.facts}>
        {cells > 0 && (
          <>
            <dt>{tx("Cells")}</dt>
            <dd data-testid="make-hand-cells">
              {came.from || came.made !== "drawn here"
                ? tx`${cw} × ${ch} · ${cells}, found by the gaps`
                : tx`${cw} × ${ch} · ${cells}, as drawn`}
            </dd>
          </>
        )}
        {kind === "sheet" && cells > 0 && (
          <>
            <dt>{tx("Names")}</dt>
            <dd data-testid="make-hand-names">
              {groups.map((g) => (
                <span key={g.from} className={styles.chip}>
                  {g.from === g.to ? `${g.name} ${g.from}` : `${g.name} ${g.from}–${g.to}`}
                </span>
              ))}
            </dd>
          </>
        )}
        {came.colours && (
          <>
            <dt>{tx("Colours")}</dt>
            <dd data-testid="make-hand-colours">
              {ours === of ? tx`${of} · all of them the game's` : tx`${of} · ${ours} of them the game's`}
              {came.colours.others.length > 0 && (
                <span className={styles.swatches} aria-label={tx("Colours the game does not have")}>
                  {came.colours.others.slice(0, 12).map((c) => (
                    <i key={c} style={{ background: c }} title={c} />
                  ))}
                </span>
              )}
            </dd>
          </>
        )}
        {came.sound && (
          <>
            <dt>{tx("Sound")}</dt>
            <dd className={styles.mono} data-testid="make-hand-sound">
              {tx`${seconds} s · peak ${peak}% · ${trimmed} s of silence trimmed`}
            </dd>
          </>
        )}
        <dt>{tx("From")}</dt>
        <dd data-testid="make-hand-note">
          <span>
            <span className={styles.place}>{place}</span>
            {` · ${tx("by you, yours")}`}
          </span>
        </dd>
      </dl>
    </div>
  );
}

/** A sound that came in, heard: Play, and Stop while it plays. */
function Hear({ url }: { url: string }) {
  const tx = useTx();
  const [playing, setPlaying] = useState(false);
  const sound = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => sound.current?.pause(), []);
  const press = () => {
    if (playing) {
      sound.current?.pause();
      setPlaying(false);
      return;
    }
    const one = new Audio(url);
    sound.current = one;
    one.onended = () => setPlaying(false);
    setPlaying(true);
    void one.play().catch(() => setPlaying(false));
  };
  return (
    <div className={styles.row}>
      <button type="button" aria-pressed={playing} onClick={press}>
        {playing ? tx("Stop") : tx("Play")}
      </button>
    </div>
  );
}

/** Draw it here: a cell a frame, side by side, in the game's own colours; Done brings it in. */
function Drawing({ cell, count }: { cell: [number, number]; count: number }) {
  const tx = useTx();
  const palette = useMake((s) => s.palette);
  const inks = palette?.length ? palette.slice(0, 16) : FIRST_INKS;
  const [ink, setInk] = useState<string | null>(inks[0] ?? null);
  const [cw, ch] = cell;
  const [w, h] = [cw * count, ch];
  const zoom = Math.max(2, Math.min(16, Math.floor(Math.min(600 / w, 220 / h))));
  const canvas = useRef<HTMLCanvasElement>(null);
  const down = useRef(false);
  useEffect(() => {
    canvas.current?.getContext("2d")?.clearRect(0, 0, w, h);
  }, [w, h]);
  const last = useRef<[number, number] | null>(null);
  // A pixel a step from the last one to here, so a quick stroke is a line and not dots.
  const paint = (e: { clientX: number; clientY: number }) => {
    const el = canvas.current;
    const pen = el?.getContext("2d");
    if (!el || !pen) return;
    const box = el.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.left) / box.width) * w);
    const y = Math.floor(((e.clientY - box.top) / box.height) * h);
    const [x0, y0] = last.current ?? [x, y];
    last.current = [x, y];
    const steps = Math.max(Math.abs(x - x0), Math.abs(y - y0), 1);
    if (ink) pen.fillStyle = ink;
    for (let i = 0; i <= steps; i++) {
      const px = Math.round(x0 + ((x - x0) * i) / steps);
      const py = Math.round(y0 + ((y - y0) * i) / steps);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      if (ink) pen.fillRect(px, py, 1, 1);
      else pen.clearRect(px, py, 1, 1);
    }
  };
  const done = () => {
    canvas.current?.toBlob((blob) => {
      if (!blob) return;
      void blob.arrayBuffer().then((buffer) => {
        const cells = Array.from({ length: count }, (_, i) => ({ x: i * cell[0], y: 0, w: cell[0], h: cell[1] }));
        void takeBytes("drawing.png", new Uint8Array(buffer), "drawn here", cells);
      });
    }, "image/png");
  };
  return (
    <div className={styles.came} role="group" aria-label={tx("Draw it here")}>
      <div className={styles.cameHead}>
        <b>{tx("Draw it here")}</b>
        <span className={styles.quiet}>{count === 1 ? `${cw} × ${ch}` : tx`${count} frames of ${cw} × ${ch}`}</span>
        <span className={styles.grow} />
        <button type="button" onClick={() => void executeAction("studio.make.hand.drop")}>
          {tx("Not this one")}
        </button>
        <button type="button" data-primary="" onClick={done}>
          {tx("Done")}
        </button>
      </div>
      <div className={styles.inks} role="radiogroup" aria-label={tx("Inks")}>
        {inks.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={ink === c}
            aria-label={c}
            className={styles.ink}
            style={{ background: c }}
            onClick={() => setInk(c)}
          />
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={ink === null}
          className={styles.rubber}
          onClick={() => setInk(null)}
        >
          {tx("Rubber")}
        </button>
        <span className={styles.quiet}>
          {palette?.length ? tx("the game's own colours") : tx("the game has no colours yet")}
        </span>
      </div>
      <div
        className={styles.board}
        style={{ width: w * zoom, height: h * zoom, "--cell": `${cell[0] * zoom}px` } as CSSProperties}
      >
        <canvas
          ref={canvas}
          width={w}
          height={h}
          aria-label={tx("The drawing")}
          data-testid="make-hand-board"
          style={{ width: w * zoom, height: h * zoom }}
          onPointerDown={(e) => {
            down.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            paint(e);
          }}
          onPointerMove={(e) => down.current && paint(e)}
          onPointerUp={() => {
            down.current = false;
            last.current = null;
          }}
        />
      </div>
    </div>
  );
}

/** A file dropped on Make from the browser's own drag (the app's window takes paths: makeDrop). */
export function dropOnMake(e: DragEvent<HTMLElement>): boolean {
  const file = e.dataTransfer?.files?.[0];
  if (!file) return false;
  e.preventDefault();
  void file.arrayBuffer().then((buffer) => takeBytes(file.name, new Uint8Array(buffer), "dropped here"));
  return true;
}
