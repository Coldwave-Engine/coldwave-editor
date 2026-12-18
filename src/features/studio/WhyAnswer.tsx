import { executeAction } from "@/platform/actions";
import { Fragment } from "react";
import { useTx } from "@/platform/i18n";
import type { EngineValue, EngineWriter } from "@/platform/ipc";
import { T } from "@/ui";
import { plainName } from "./groups";
import { fieldText } from "./model";
import { useStudio } from "./store";
import { clock } from "./time";
import { useWatch } from "./watch";
import { useWhy } from "./why";
import { useLanded } from "./pick";
import { PointInWorld } from "./WhyCard";
import { earlier, ran, stepOf, whereOf, whereText } from "./whyModel";
import pause from "./Pause.module.css";
import styles from "./Studio.module.css";
import { thingById } from "./thingIndex";

/** A line of a file of the game: pressed, it opens there in Code. */
function Line({ file, line }: { file: string; line: number }) {
  return (
    <button
      type="button"
      className={styles.whyLink}
      data-why-line={`${file}:${line}`}
      onClick={() => void executeAction("studio.why.open", { file, line })}
    >
      {whereText({ file, line })}
    </button>
  );
}

/** A moment of the game: pressed, the game goes back there and the answer is asked again for it. */
function Moment({ step, since }: { step: number; since: boolean }) {
  const tx = useTx();
  const now = useStudio((s) => s.step);
  const at = clock(step);
  return (
    <button
      type="button"
      className={styles.whyLink}
      data-why-step={step}
      disabled={step >= now}
      title={step >= now ? undefined : tx("Go back to this moment")}
      onClick={() => void executeAction("studio.game.seek", step)}
    >
      {since ? tx`since ${at}` : tx`at ${at}`}
    </button>
  );
}

const said = (value: EngineValue | null) => (value ? fieldText(value) : "");

/** Who wrote: a script's function, the scene, a system by its name, a hand. */
function useWho() {
  const tx = useTx();
  return (writer: EngineWriter) =>
    writer.kind === "script"
      ? (writer.function ?? tx("script"))
      : writer.kind === "scene"
        ? tx("scene")
        : writer.kind === "system"
          ? (writer.system ?? tx("engine"))
          : writer.kind === "client"
            ? tx("by hand")
            : writer.kind === "engine"
              ? tx("engine")
              : writer.kind === "default"
                ? tx("not written")
                : // Written before who writes what was kept: the note under the card says since when.
                  tx("before it was kept");
}

/**
 * Who wrote a value, as rows like a stopped script's: who, then where, when, how often and
 * what it was before; under it the functions that called.
 */
function Writer({ writer, before = false }: { writer: EngineWriter; before?: boolean }) {
  const tx = useTx();
  const who = useWho()(writer);
  const where = whereOf(writer);
  const step = stepOf(writer);
  const writes = writer.writes ?? 1;
  // A scene file writes over nothing: what a value "was" before it is only the component's start.
  const was = writer.kind === "scene" ? "" : said(writer.old);
  const rest = [
    where && <Line key="line" file={where.file} line={where.line} />,
    step !== null && <Moment key="moment" step={step} since={ran(writer)} />,
    ran(writer) && tx`${writes} writes`,
    was !== "" && tx`was ${was}`,
  ].filter(Boolean);
  return (
    <>
      <div className={pause.row} data-why={before ? "before" : writer.kind}>
        <span className={pause.name}>{before ? tx`before, ${who}` : who}</span>
        <span className={`${pause.value} ${styles.whyValue}`}>
          {rest.map((part, i) => (
            <Fragment key={i}>
              {i > 0 && " · "}
              {part}
            </Fragment>
          ))}
        </span>
      </div>
      {writer.callers.slice(0, 2).map((caller) => {
        const by = caller.function || caller.file;
        return (
          <div key={`${caller.file}:${caller.line}`} className={pause.row} data-why="caller">
            <span className={pause.name}>{tx`called by ${by}`}</span>
            <span className={`${pause.value} ${styles.whyValue}`}>
              <Line file={caller.file} line={caller.line} />
            </span>
          </div>
        );
      })}
    </>
  );
}

/**
 * The answer to "Why?", where the card's values were: what was asked about, who wrote it
 * (a line to open, a moment to go back to), who made the thing. One shape whatever was
 * pointed at: a value, the thing, or a pixel.
 */
export function WhyAnswer() {
  const tx = useTx();
  const why = useWhy();
  const { ask, value, made, hit, behind } = why;
  // Whether the value asked about is the one watched: its button stops it.
  const watched = useWatch((s) => s.watched);
  const named = useStudio((s) => thingById(s.entities, ask?.entity)?.name ?? null);
  const landed = useLanded(ask?.entity);
  if (!ask) return null;
  const { field } = why;
  const before = value && earlier(value.writer, value.history);
  const drawer = hit ? plainName(hit.kind) : "";
  const since = clock(why.since ?? 0);
  const layer = hit?.layer ?? 0;
  const fieldName = field?.field ?? "";
  const watching =
    !!watched &&
    !!field &&
    watched.component === field.component &&
    watched.field === field.field &&
    (watched.entity === ask?.entity || (named !== null && watched.entity === named));
  return (
    <section className={styles.why} data-testid="studio-why" data-busy={why.busy ?? undefined} aria-label={tx("Why?")}>
      <div className={styles.whyHead}>
        <span className={styles.whyTitle}>
          <T>Why?</T>
        </span>
        <button type="button" className={styles.whyBack} onClick={() => void executeAction("studio.why.close")}>
          <T>Values</T>
        </button>
      </div>
      {why.slow && (
        <p className={styles.whyNote} role="status">
          <T>Replaying to know…</T>
        </p>
      )}
      {why.problem && (
        <p className={styles.whyNote} role="alert">
          {why.problem}
        </p>
      )}
      <div className={pause.rows}>
        {hit && (
          <div className={pause.row} data-why="drawn">
            <span className={pause.name}>
              <T>drawn by</T>
            </span>
            <span className={`${pause.value} ${styles.whyValue}`}>
              {tx`${drawer}, layer ${layer}`}
              {behind > 0 && <> · {tx`${behind} behind`}</>}
            </span>
          </div>
        )}
        {landed && (
          <div className={pause.row} data-why="point">
            <span className={pause.name}>
              <T>pressed at</T>
            </span>
            <span className={`${pause.value} ${styles.whyValue}`}>
              <PointInWorld at={landed} />
            </span>
          </div>
        )}
        {value && field && (
          <div className={pause.row} data-why="value">
            <span className={pause.name}>
              {plainName(field.component)} {plainName(field.field)}
            </span>
            <span className={`${pause.value} ${styles.whyValue}`}>{said(value.value)}</span>
          </div>
        )}
        {value && field && ask.kind === "value" && (
          <div className={pause.row} data-why="watch">
            <span className={pause.name}>
              <T>timeline</T>
            </span>
            <span className={`${pause.value} ${styles.whyValue}`}>
              <button
                type="button"
                className={styles.whyLink}
                onClick={() =>
                  void (watching ? executeAction("studio.watch.stop") : executeAction("studio.watch.value"))
                }
              >
                {watching ? tx("Stop watching") : tx`Watch ${fieldName} over the recorded run`}
              </button>
            </span>
          </div>
        )}
        {value && <Writer writer={value.writer} />}
        {before && <Writer writer={before} before />}
        {made && (
          <div className={pause.row} data-why="made">
            <span className={pause.name}>
              <T>made by</T>
            </span>
            <span className={`${pause.value} ${styles.whyValue}`}>
              {whereOf(made) ? <Line file={made.file!} line={made.line!} /> : (made.system ?? made.kind)}
              {made.first !== null && (
                <>
                  {" · "}
                  <Moment step={made.first} since={false} />
                </>
              )}
            </span>
          </div>
        )}
      </div>
      {why.busy !== "replaying" && !why.problem && !why.whole && (
        <p className={styles.whyNote} data-why="since">{tx`Known since ${since}`}</p>
      )}
      {!why.busy && !why.problem && !why.whole && why.held && (
        <button
          type="button"
          className={styles.whyAsk}
          data-why="replay"
          onClick={() => void executeAction("studio.why.replay")}
        >
          <T>Replay to know all: it would undo what you set by hand</T>
        </button>
      )}
      {why.busy !== "replaying" && !why.problem && (
        <button type="button" className={styles.whyAsk} onClick={() => void executeAction("studio.why.ask")}>
          <T>Ask</T>
        </button>
      )}
    </section>
  );
}
