/**
 * Why? of a part's field, as code frame 1 hangs it under a line: a head that says the thing, the
 * field, its value and the step ("hero · Mover.vx is 48.0 at step 132, 0:02.2"), then "Written
 * by", the line that wrote it last (", this line" when it is the line the peek hangs under, "you
 * are here" at its right), and "Before", what the run before wrote and from when to when, with
 * "Go to step N" to go back there. All of it is the engine's answer to Why? (why.ts).
 */
import type { ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineValue, EngineWriter } from "@/platform/ipc";
import { Icon } from "@/ui/kit/Icon";
import { fieldText } from "./model";
import { useStudio } from "./store";
import { clock } from "./time";
import { useWhy } from "./why";
import { whereOf, whereText, writerOf } from "./whyModel";
import own from "./CodePeek.module.css";
import { thingById } from "./thingIndex";

/** A value as the text writes it: a string in its quotes. */
const said = (value: EngineValue | null) =>
  value === null ? "" : value.kind === "text" ? `"${value.value}"` : fieldText(value).replace(/^-/, "−");

/** The steps a run of writes covers: "at step 132", or "from step 61 to 131". */
function useSpan() {
  const tx = useTx();
  return (w: EngineWriter) => {
    const first = w.first;
    const last = w.last ?? w.first;
    if (last === null) return "";
    return first !== null && first !== last ? tx`from step ${first} to ${last}` : tx`at step ${last}`;
  };
}

/** Who wrote, where it is not a line of a file. */
function useHand() {
  const tx = useTx();
  return (w: EngineWriter): string => {
    const who = writerOf(w);
    if (who.kind === "system") return tx`the engine's ${who.name}`;
    if (who.kind === "you") return tx("you, by hand");
    if (who.kind === "hand") return who.name;
    if (who.kind === "editor") return tx("the editor");
    if (who.kind === "nothing") return tx("nothing: it is the part's start value");
    if (who.kind === "unknown") return tx("not known: it was written before writes were kept");
    return tx("the engine");
  };
}

function Place({ writer }: { writer: EngineWriter }) {
  const where = whereOf(writer);
  if (!where) return null;
  return (
    <button
      type="button"
      className={own.link}
      data-why-line={`${where.file}:${where.line}`}
      onClick={() => void executeAction("studio.why.open", { file: where.file, line: where.line })}
    >
      {whereText(where)}
    </button>
  );
}

function Row({ label, says, end }: { label: string; says: ReactNode; end?: ReactNode }) {
  return (
    <div className={own.row}>
      <span className={own.label}>{label}</span>
      <span className={own.says}>{says}</span>
      {end && <span className={own.end}>{end}</span>}
    </div>
  );
}

/** `file` and `line` (from 1): where the peek hangs, as the game names the file. */
export function ValuePeek({ file, line, close }: { file: string | null; line: number; close: () => void }) {
  const tx = useTx();
  const span = useSpan();
  const hand = useHand();
  const { ask, value, field, busy, problem } = useWhy();
  const thing = useStudio((s) => thingById(s.entities, ask?.entity)?.name ?? ask?.entity ?? "");
  const writer = value?.writer ?? null;
  const before = value?.history[0] ?? null;
  const here = (w: EngineWriter) => w.file === file && w.line === line;
  const sameAs = (a: EngineWriter, b: EngineWriter) => !!whereOf(a) && a.file === b.file && a.line === b.line;
  const back = before ? (before.last ?? before.first) : null;
  const now = useStudio((s) => s.step);
  const step = value?.step ?? 0;
  const at = clock(step);
  return (
    <section className={own.card} data-testid="studio-why" data-busy={busy ?? undefined} aria-label={tx("Why?")}>
      <div className={own.head}>
        <span className={own.title}>
          <b>{thing}</b>
          {field && (
            <>
              {" · "}
              <b>
                {field.component}.{field.field}
              </b>
            </>
          )}
          {value && (
            <>
              {" "}
              {tx("is")} <b className={own.mono}>{said(value.value)}</b> {tx`at step ${step}, ${at}`}
            </>
          )}
        </span>
        <button type="button" className={own.close} aria-label={tx("Close")} title={tx("Close  Esc")} onClick={close}>
          <Icon name="x" />
        </button>
      </div>
      {problem && (
        <p className={own.note} role="alert">
          {problem}
        </p>
      )}
      {!problem && !value && <p className={own.note}>{tx("Asking the engine…")}</p>}
      {writer && (
        <Row
          label={tx("Written by")}
          says={
            whereOf(writer) ? (
              <>
                <Place writer={writer} />
                {here(writer) && tx(", this line,")} {span(writer)}
              </>
            ) : (
              <>
                {hand(writer)} {span(writer)}
              </>
            )
          }
          end={here(writer) ? tx("you are here") : undefined}
        />
      )}
      {before && (
        <Row
          label={tx("Before")}
          says={
            <>
              <b className={own.mono}>{said(before.new)}</b> {span(before)}
              {writer && sameAs(before, writer) ? (
                tx(", the same line.")
              ) : whereOf(before) ? (
                <>
                  {", "}
                  <Place writer={before} />
                </>
              ) : (
                <>, {hand(before)}</>
              )}
            </>
          }
          end={
            back !== null && back < now ? (
              <button
                type="button"
                className={own.link}
                data-why-step={back}
                onClick={() => void executeAction("studio.game.seek", back)}
              >
                {tx`Go to step ${back}`}
              </button>
            ) : undefined
          }
        />
      )}
    </section>
  );
}
