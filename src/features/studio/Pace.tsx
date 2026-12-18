/**
 * The game's pace in the dock line while it falls short (R9a, R9b), and "Where a picture's
 * time goes", the dock panel its Why? opens. Every number is counted here, from the pictures
 * that reached this window, and says so.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { gameBehind, picturesBehind, usePace, type Pace, type Part } from "./gamePace";
import { selfProfile } from "./selfProfile";
import { useStepCost } from "./stepCost";
import { grouped } from "./time";
import dockLine from "./DockLine.module.css";
import styles from "./Surface.module.css";

/** The time a step has at sixty steps a second. */
const STEP_MS = 1000 / 60;
const round = (n: number) => Math.round(n);
const ms = (n: number) => n.toFixed(1);

function partName(part: Part, tx: ReturnType<typeof useTx>): string {
  switch (part) {
    case "engine":
      return tx("stepped, drawn and made into a PNG");
    case "sent":
      return tx("sent here as text");
    case "decoded":
      return tx("decoded and shown");
    case "waiting":
      return tx("waiting on this machine");
  }
}

/** The part most of a slow picture's time went to, in a word or two. */
function partWord(part: Part, tx: ReturnType<typeof useTx>): string {
  switch (part) {
    case "engine":
      return tx("the engine");
    case "sent":
      return tx("as text");
    case "decoded":
      return tx("decoding");
    case "waiting":
      return tx("the machine");
  }
}

/** The order the frame lists a picture's parts in. */
const SHOWN: Part[] = ["engine", "sent", "decoded", "waiting"];

/**
 * The dock line's pace, only while the game falls short: pictures behind with every step
 * made ("60 steps a second · 41 pictures a second, shown here  Why?"), or the game itself
 * behind ("41 of 60 steps a second, counted here · behind  Why?", which opens why: StepsBehind.tsx).
 * Null otherwise.
 */
export function PaceLine() {
  const tx = useTx();
  const pace = usePace((s) => s.pace);
  if (!pace) return null;
  const steps = round(pace.steps);
  const wanted = round(pace.wanted);
  const pictures = round(pace.pictures);
  if (gameBehind(pace)) {
    return (
      <span className={styles.paceLine} data-testid="studio-pace" data-whole="">
        <span className={styles.paceWords}>
          <span className={styles.paceNumber}>{steps}</span> {tx`of ${wanted} steps a second, counted here`}
        </span>
        {/* "behind" is never cut: the words before it give way. */}
        <span className={dockLine.last}>
          {" · "}
          <span className={styles.paceBehind}>{tx("behind")}</span>
        </span>{" "}
        <button type="button" className={styles.profilerAsk} onClick={() => void executeAction("studio.behind.show")}>
          {tx("Why?")}
        </button>
      </span>
    );
  }
  if (!picturesBehind(pace)) return null;
  return (
    <span className={styles.paceLine} data-testid="studio-pace" data-whole="">
      <span className={styles.paceWords}>
        {tx`${steps} steps a second`}
        {" · "}
        <span className={styles.paceNumber}>{pictures}</span> {tx("pictures a second, shown here")}
      </span>{" "}
      <button type="button" className={styles.profilerAsk} onClick={() => void executeAction("studio.pace.show")}>
        {tx("Why?")}
      </button>
    </span>
  );
}

/** One part's row: its name, a bar on the panel's scale, its time and who counted it. */
function PartRow({ name, value, scale }: { name: string; value: number; scale: number }) {
  const tx = useTx();
  return (
    <div className={styles.paceRow}>
      <span>{name}</span>
      <span className={styles.paceTrack}>
        <span className={styles.paceBar} style={{ width: `${Math.min(100, (value / scale) * 100)}%` }} />
      </span>
      <span className={styles.paceMs}>{tx`${ms(value)} ms`}</span>
      <span className={styles.profilerQuiet}>{tx("counted here")}</span>
    </div>
  );
}

function stepsCompared(tx: ReturnType<typeof useTx>): string | null {
  const steps = useStepCost.getState().steps;
  if (!steps.length) return null;
  const sorted = steps.map((s) => s.ms).sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1]!.toFixed(2);
  const worst = sorted.at(-1)!.toFixed(2);
  return tx`median ${median} ms · worst ${worst} ms`;
}

/** "Where a picture's time goes": over the lanes, opened by the dock line's Why?. */
export function PacePanel() {
  const tx = useTx();
  const pace = usePace((s) => s.pace);
  // Read again with the pace, once a second.
  useStepCost((s) => s.steps.length);
  if (!pace) {
    return (
      <div className={styles.profiler} data-testid="studio-pace-panel">
        <PaceHead pace={null} />
        <p className={styles.profilerSaid}>
          {tx("Play the game: its pictures are counted as they reach this window.")}
        </p>
      </div>
    );
  }
  const scale = Math.max(pace.total, STEP_MS) * 1.15;
  const compared = stepsCompared(tx);
  return (
    <div className={styles.profiler} data-testid="studio-pace-panel">
      <PaceHead pace={pace} />
      <div className={styles.profilerBody}>
        <div className={styles.profilerLeft}>
          <div className={styles.profilerQuiet}>{tx("Where a picture's time goes")}</div>
          {/* Over the rows' bars, on their scale: a row's bar and its part of this one line up. */}
          <div className={styles.paceRow} data-stack aria-hidden="true">
            <span />
            <span className={styles.paceStack}>
              {SHOWN.map((part) => (
                <span key={part} data-part={part} style={{ width: `${(pace.parts[part] / scale) * 100}%` }} />
              ))}
              <i style={{ left: `${(STEP_MS / scale) * 100}%` }} />
              <b style={{ left: `${(STEP_MS / scale) * 100}%` }}>16.7 ms</b>
            </span>
          </div>
          {SHOWN.map((part) => (
            <PartRow key={part} name={partName(part, tx)} value={pace.parts[part]} scale={scale} />
          ))}
          <p className={styles.profilerSentence}>
            {gameBehind(pace)
              ? tx("The game is late: fewer steps are made than its speed asks for.")
              : tx(
                  "The game is not late: every step is made, and the run is the test as before. Fewer of its pictures reach this window.",
                )}
          </p>
        </div>
        <div className={styles.profilerRight}>
          <div className={styles.profilerQuiet}>{tx("The slowest pictures")}</div>
          {pace.slowest.map((p) => (
            <div key={`${p.step}:${p.ms}`} className={styles.paceSlow}>
              <span>{grouped(p.step)}</span>
              <span>{tx`${ms(p.ms)} ms`}</span>
              <span className={styles.profilerQuiet}>{partWord(p.most, tx)}</span>
            </div>
          ))}
          {compared && (
            <>
              <div className={styles.profilerQuiet}>{tx("A step, for comparison")}</div>
              <div className={styles.paceCompared}>{compared}</div>
            </>
          )}
          <EngineParts />
          <button type="button" className={styles.profilerAsk} onClick={() => void executeAction("studio.self.show")}>
            {tx("The editor's own speed")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The engine's own parts of its side of a picture, when it times them: where "the engine" went. */
function EngineParts() {
  const tx = useTx();
  const { stages } = selfProfile();
  const { draw, read, encode, text } = stages;
  if (!draw || !read || !encode || !text) return null;
  const [drawn, readBack, encoded, made] = [draw, read, encode, text].map((part) => ms(part.median));
  return (
    <>
      <div className={styles.profilerQuiet}>{tx("The engine's side, as it timed it")}</div>
      <div className={styles.paceCompared}>
        {tx`drawn ${drawn} · read back ${readBack} · encoded ${encoded} · text ${made} ms`}
      </div>
    </>
  );
}

function PaceHead({ pace }: { pace: Pace | null }) {
  const tx = useTx();
  const pictures = pace ? round(pace.pictures) : null;
  const steps = pace ? round(pace.steps) : null;
  const took = pace ? ms(pace.total) : null;
  const seconds = pace ? round(pace.seconds) : null;
  return (
    <div className={styles.profilerHead}>
      <b>{pictures === null ? tx("Where a picture's time goes") : tx`${pictures} pictures a second`}</b>
      {pace && (
        <span className={styles.profilerQuiet}>
          {gameBehind(pace) ? tx`the game makes ${steps} steps a second` : tx`the game makes all ${steps} steps`}
          {"; "}
          {tx`a picture takes ${took} ms to reach this window, of the 16.7 a step has · the last ${seconds} s`}
        </span>
      )}
      <span className={styles.profilerGrow} />
      <button
        type="button"
        className={styles.profilerClose}
        title={tx("Close")}
        aria-label={tx("Close Where a picture's time goes")}
        onClick={() => void executeAction("studio.dock.close")}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
        </svg>
      </button>
    </div>
  );
}
