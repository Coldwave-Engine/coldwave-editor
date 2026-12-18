/**
 * A script that failed part way through a step, as the published frame draws it ("A script
 * stops"): the game stays on screen, held at that step; the thing the script ran for is
 * named in red where it stands; the transport says which script stopped and at which step;
 * and under it, in the timeline's place, the sentence, the way to the line and the line
 * itself as the file has it now. Nothing covers the picture.
 */
import clsx from "clsx";
import { Fragment } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useBoxOf, useExcerpt, useStopThing } from "./held";
import { nilMarks, sceneName, sentenceEnd, type Stop } from "./stop";
import { nilNames, nilWhy, nilWords, useStopWhy, whyKey, writerPlace } from "./stopNil";
import { useStudio } from "./store";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./Held.module.css";

/** "hero.luau: the engine's words", for a stop the engine gave no line for. */
function inFile(name: string, error: string, tx: ReturnType<typeof useTx>): string {
  return tx`${name}: ${error}`;
}

/** A line of the excerpt, the value that had none marked under its words where the line names it. */
function LineWords({ text, nil }: { text: string; nil: readonly string[] }) {
  const marks = nilMarks(text, nil);
  if (marks.length === 0) return <>{text}</>;
  return (
    <>
      {marks.map((at, i) => (
        <Fragment key={at.from}>
          {text.slice(marks[i - 1]?.to ?? 0, at.from)}
          <span className={styles.nil} data-nil="">
            {text.slice(at.from, at.to)}
          </span>
        </Fragment>
      ))}
      {text.slice(marks.at(-1)!.to)}
    </>
  );
}

function fileOf(stop: Stop): string | null {
  return stop.name?.split("/").pop() ?? null;
}

/** A cross in a circle: the one sign of a failure, in its colour. */
function FailSign() {
  return (
    <svg className={styles.sign} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
    </svg>
  );
}

/**
 * Over the held picture: the scene and the step it is held at, at the top left; the thing
 * the script ran for outlined in red with its name and the line. Only words and lines: the
 * picture is not dimmed.
 */
export function StopMarks({ stop }: { stop: Stop }) {
  const tx = useTx();
  const scene = useStudio((s) => sceneName(s.scene));
  const step = useStudio((s) => s.step);
  const thing = useStopThing(stop);
  const box = useBoxOf(thing?.id ?? null);
  const file = fileOf(stop);
  const line = stop.line === null ? null : stop.line + 1;
  return (
    <>
      <div className={clsx(kit.tag, styles.held)} data-testid="studio-held">
        {scene && <b className={styles.scene}>{scene}</b>}
        <span className={kit.q}>{tx`held at step ${step}`}</span>
      </div>
      {box && thing && (
        <>
          <span
            className={styles.ring}
            data-stopped-for={thing.id}
            style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }}
          />
          {/* A press on the name picks the thing, in the picture and the list. */}
          <button
            type="button"
            className={clsx(kit.name, styles.name)}
            data-testid="studio-stop-thing"
            style={{ left: `${box.left}%`, top: `${box.top}%` }}
            // The press is the name's, not a pick of what is drawn under it.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void executeAction("studio.stop.pick");
            }}
          >
            {file && line !== null ? `${thing.name} · ${file}:${line}` : thing.name}
          </button>
        </>
      )}
    </>
  );
}

/** At the right of the transport, in the test's place: which script stopped, and at which step. */
export function StopAt({ stop }: { stop: Stop }) {
  const tx = useTx();
  const step = useStudio((s) => s.step);
  const file = fileOf(stop);
  return (
    <span className={styles.at} role="status">
      <FailSign />
      {file ? tx`${file} stopped at step ${step}` : tx`A script stopped at step ${step}`}
    </span>
  );
}

/**
 * Under the transport, in the timeline's place while the game is held: the sentence (the
 * place, then the engine's own words), what happens next, the way to the line, and the
 * line itself between its neighbours.
 */
export function StopFoot({ stop }: { stop: Stop }) {
  const tx = useTx();
  const step = useStudio((s) => s.step);
  const lines = useExcerpt(stop);
  const file = fileOf(stop);
  const line = stop.line === null ? null : stop.line + 1;
  // The value that had none, when the engine names it, is said in a person's words; else the engine's own.
  const nil = stop.nil ?? null;
  const words = (nil ? nilWords(nil, tx) : null) ?? sentenceEnd(stop.message);
  const since = nil?.since ?? null;
  // Which line last wrote it, and the answer to "Why has it no value?", when the engine says.
  const writer = nil ? writerPlace(nil) : null;
  const why = nil ? nilWhy(nil, tx) : null;
  const asked = useStopWhy((s) => s.asked) === whyKey(stop, step);
  // With no place named, the engine's words stand under a plain heading.
  const said = file && line !== null ? tx`${file}, line ${line}: ${words}` : file ? inFile(file, words, tx) : null;
  return (
    <div className={styles.foot} role="alert" data-when={stop.when} data-testid="studio-stop">
      <div className={styles.said}>
        <h2 className={styles.sentence}>{said ?? tx("The game stopped")}</h2>
        {said === null && <p className={styles.words}>{words}</p>}
        {why !== null && asked ? (
          <p className={styles.next} role="status" data-testid="studio-stop-why">
            {why}
          </p>
        ) : (
          <p
            className={styles.next}
          >{tx`The game holds step ${step} and goes on when the script is saved without the mistake.`}</p>
        )}
        <div className={styles.acts}>
          {stop.file && (
            <button
              type="button"
              className={clsx(kit.btn, kit.forward)}
              onClick={() => void executeAction("studio.stop.open")}
            >
              {file && line !== null ? tx`Open ${file} at line ${line}` : tx`Open ${file ?? ""}`}
            </button>
          )}
          {why !== null && (
            <button
              type="button"
              className={clsx(kit.btn, kit.quiet)}
              aria-pressed={asked}
              onClick={() => void executeAction("studio.stop.why")}
            >
              {tx("Why has it no value?")}
            </button>
          )}
        </div>
      </div>
      {lines !== null && lines.length > 0 && (
        <div className={styles.source}>
          <pre className={styles.lines} aria-label={tx`${file ?? ""} around line ${line ?? 0}`}>
            {lines.map((l) => (
              <span key={l.number} className={styles.line} data-at={l.at || undefined}>
                <span className={styles.number}>{l.number}</span>
                <LineWords text={l.text} nil={l.at && nil ? nilNames(nil) : []} />
                {"\n"}
              </span>
            ))}
          </pre>
          {since !== null && (
            <p className={styles.since} data-testid="studio-stop-since">
              {tx`no value since step ${since}`}
              {writer !== null && (
                <>
                  {" · "}
                  {tx("last written by")}{" "}
                  <button
                    type="button"
                    className={styles.writer}
                    data-testid="studio-stop-writer"
                    onClick={() => void executeAction("studio.stop.writer")}
                  >
                    {writer}
                  </button>
                </>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
