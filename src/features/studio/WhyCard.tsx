/**
 * "Why?" in the docked Inspector, as the frame draws it: a card that hangs under the row
 * that asked, the rows below it standing under it. Its head says what was asked about and the step it is
 * answered for; its rows say who wrote it (the line, which opens in Code), what it was before
 * (and goes back there), and the value over the whole run on the timeline. Names, values and
 * lines are in the code face; the words between them in the UI face. Asking the agent, and a
 * replay that would undo values set by hand, are actions of the list of commands, not of the
 * card. The card over the picture keeps its own answer (WhyAnswer).
 */
import type { ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineValue, EngineWriter } from "@/platform/ipc";
import { T } from "@/ui";
import { plainName } from "./groups";
import { Icon } from "@/ui/kit/Icon";
import { shownText } from "./model";
import { useLanded } from "./pick";
import { is3D } from "./space";
import { useStudio } from "./store";
import { useWatch } from "./watch";
import { useWhy } from "./why";
import { stepOf, whereText, writerOf } from "./whyModel";
import styles from "./Studio.module.css";
import { thingById } from "./thingIndex";

/** A value as the Inspector shows it: a place with one decimal. */
const said = (value: EngineValue | null | undefined, component?: string, field?: string) =>
  value ? shownText(value, undefined, component, field) : "";

function Line({ file, line }: { file: string; line: number }) {
  const tx = useTx();
  const where = whereText({ file, line });
  return (
    <button
      type="button"
      className={styles.whyCardLink}
      title={tx`Open ${where} in Code`}
      onClick={() => void executeAction("studio.why.open", { file, line })}
    >
      {where}
    </button>
  );
}

/** A point of a 3D world as the engine gave it: x, y and z, each number whole. */
export function PointInWorld({ at }: { at: readonly [number, number, number] }) {
  return (
    <>
      {(["x", "y", "z"] as const).map((axis, i) => (
        <span key={axis} data-axis={axis}>
          {i > 0 && " "}
          {axis} <b className={styles.whyCardName}>{String(at[i])}</b>
        </span>
      ))}
    </>
  );
}

/** One of the engine's systems, in plain words as the frame says "the engine's mover". */
function systemWords(system: string, tx: ReturnType<typeof useTx>): string {
  if (system === "physics") return tx("the engine's physics");
  if (system === "animation") return tx("the engine's animation");
  if (system === "ui") return tx("the engine's interface");
  return tx`the engine's ${system}`;
}

/** Who wrote the value, in the frame's order: who first (a line opens in Code), then the step. */
function WrittenBy({ writer }: { writer: EngineWriter }) {
  const tx = useTx();
  const said = writerOf(writer);
  const name = (text: string) => <b className={styles.whyCardName}>{text}</b>;
  const at = (step: number | null) => (step === null ? null : <> {tx`at step ${step}`}</>);
  switch (said.kind) {
    case "line":
      return (
        <>
          <Line file={said.file} line={said.line} />
          {at(said.step)}
          {said.fn && <>: {name(said.fn)}</>}
        </>
      );
    case "system":
      return (
        <>
          {systemWords(said.name, tx)}
          {at(said.step)}
        </>
      );
    case "you":
      return (
        <>
          <T>you</T>
          {at(said.step)}
        </>
      );
    case "hand":
      return (
        <>
          {said.name}
          {at(said.step)}
        </>
      );
    case "editor":
      return (
        <>
          <T>the editor</T>
          {at(said.step)}
        </>
      );
    case "engine":
      return (
        <>
          <T>the engine</T>
          {at(said.step)}
        </>
      );
    case "nothing":
      return <T>nothing: the part's start value</T>;
    case "unknown":
      return <T>not known: written before the game was watched</T>;
  }
}

function Row({
  label,
  kind,
  children,
  aside,
}: {
  label: string;
  kind: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className={styles.whyCardRow} data-why={kind}>
      <span className={styles.whyCardLabel}>{label}</span>
      <span className={styles.whyCardSays}>{children}</span>
      {aside && <span className={styles.whyCardAside}>{aside}</span>}
    </div>
  );
}

/**
 * The answer, for the thing named `thing`: hung under the row that asked (`under`), or at the
 * pane's top. `row` is the name the asking row shows ("Position", "Speed"); `pair` when that row
 * holds two fields, so the head names the one asked of ("Position x").
 */
export function WhyCard({
  thing,
  under = false,
  row,
  pair = false,
}: {
  thing: string;
  under?: boolean;
  row?: string;
  pair?: boolean;
}) {
  const tx = useTx();
  const why = useWhy();
  const now = useStudio((s) => s.step);
  const { ask, value, field, hit, behind } = why;
  // Whether the value asked about is the one watched on the timeline: its link stops it.
  const watched = useWatch((s) => s.watched);
  const named = useStudio((s) => thingById(s.entities, ask?.entity)?.name ?? null);
  // A 3D game's place is counted in its world's own units, a few of them across a scene: it is
  // said in full, not to the one decimal a 2D place is written with.
  const solid = useStudio((s) => is3D(s.components));
  const landed = useLanded(ask?.entity);
  if (!ask) return null;
  const part = solid ? undefined : field?.component;
  const watching =
    !!watched &&
    !!field &&
    watched.component === field.component &&
    watched.field === field.field &&
    (watched.entity === ask.entity || (named !== null && watched.entity === named));
  const fieldName = field?.field ?? "";
  const writer = value?.writer ?? null;
  const first = writer ? stepOf(writer) : null;
  // A scene file writes over nothing: there is no "before" to go back to.
  const was = writer && writer.kind !== "scene" ? said(writer.old, part, field?.field) : "";
  const shown = said(value?.value, part, field?.field);
  const asked = field
    ? row
      ? pair
        ? `${row} ${field.field}`
        : row
      : `${plainName(field.component)} ${plainName(field.field)}`
    : "";
  // Names and values in the code face; the words between them in the UI face.
  const head = hit ? (
    <>
      <b className={styles.whyCardName}>{thing}</b> <T>drawn here</T>
    </>
  ) : field ? (
    <>
      <b className={styles.whyCardName}>
        {thing} · {asked}
      </b>{" "}
      <T>is</T> <b className={styles.whyCardName}>{shown}</b>
    </>
  ) : (
    <>
      <b className={styles.whyCardName}>{thing}</b> <T>where it comes from</T>
    </>
  );
  return (
    <section
      className={under ? styles.whyCardUnder : styles.whyCard}
      data-testid="studio-why"
      aria-label={tx("Why?")}
      data-busy={why.busy ?? undefined}
    >
      <div className={styles.whyCardHead}>
        <span className={styles.whyCardTitle}>{head}</span>
        <span className={styles.whyCardStep}>{tx`step ${now}`}</span>
        <button
          type="button"
          className={styles.whyCardClose}
          aria-label={tx("Close")}
          title={tx("Close  Esc")}
          onClick={() => void executeAction("studio.why.close")}
        >
          <Icon name="x" small />
        </button>
      </div>
      {why.slow && (
        <p className={styles.whyCardNote} role="status">
          <T>Replaying to know…</T>
        </p>
      )}
      {why.problem && (
        <p className={styles.whyCardNote} role="alert">
          {why.problem}
        </p>
      )}
      <div className={styles.whyCardRows}>
        {hit && (
          <Row label={tx("Drawn by")} kind="drawn">
            {tx`${plainName(hit.kind)}, layer ${hit.layer ?? 0}`}
            {behind > 0 && <> · {tx`${behind} behind it`}</>}
          </Row>
        )}
        {landed && (
          <Row label={tx("Pressed at")} kind="point">
            <PointInWorld at={landed} />
          </Row>
        )}
        {writer && (
          <Row label={tx("Written by")} kind={writer.kind}>
            <WrittenBy writer={writer} />
          </Row>
        )}
        {writer && (
          <Row
            label={tx("Before")}
            kind="before"
            aside={
              was !== "" && first !== null && first > 0 ? (
                <button
                  type="button"
                  className={styles.whyCardGo}
                  disabled={first - 1 >= now}
                  onClick={() => void executeAction("studio.game.seek", first - 1)}
                >
                  {tx`Go to step ${first - 1}`}
                </button>
              ) : null
            }
          >
            {was !== "" && first !== null ? (
              <>
                <b className={styles.whyCardName}>{was}</b> {tx`at step ${Math.max(0, first - 1)}.`}
              </>
            ) : writer.kind === "unknown" ? (
              // Written before the engine kept writes: what it was then is not known either.
              <T>not known: before the game was watched</T>
            ) : (
              <T>The same since step 0. Nothing has moved it.</T>
            )}
          </Row>
        )}
        {value && field && ask.kind === "value" && (
          <Row
            label={tx("Timeline")}
            kind="watch"
            aside={
              <button
                type="button"
                className={styles.whyCardGo}
                onClick={() =>
                  void (watching ? executeAction("studio.watch.stop") : executeAction("studio.watch.value"))
                }
              >
                {watching ? tx("Stop watching") : tx`Watch ${fieldName}`}
              </button>
            }
          >
            {watching ? tx`${fieldName} has its own lane` : tx`${fieldName} over the whole run`}
          </Row>
        )}
      </div>
    </section>
  );
}
