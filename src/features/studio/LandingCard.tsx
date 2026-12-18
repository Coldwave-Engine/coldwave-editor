/**
 * The landing card (agents frame 7's right pane): with an agent picked in Party whose copy is
 * landing now, or has landed or been held, the right pane's top is its landing instead of the
 * agent's card. Its head is who, what it is about and the state in a word; then each of the seven
 * stages with the engine's line for it, the sentence that says what came of it, and what the
 * person can do now: take a landing that stands back, or land a held change again. All of it is
 * the engine's answer. The change's own lines are `copy.diff`'s; an older engine may not give them: until
 * an engine does, the card says they wait. Compare is not drawn yet.
 */
import { useEffect, type ReactNode } from "react";
import type { EngineCopy, EngineDiffFile, EngineLanding } from "@/bindings";
import { useTx } from "@/platform/i18n";

type Tx = ReturnType<typeof useTx>;
import { diffKey, landCopy, readDiff, undoLanding, useCopies } from "./copies";
import { Explained } from "./CopiesGroup";
import { entryWords, whyOf } from "./copyWords";
import { entryCells, runningCells, stageName, type Cell } from "./landing";
import own from "./LandingCard.module.css";

/** The copy of the agent picked in Party, by its row's key ("hand:3"); none for a row with no hand. */
function useCopyOf(rowKey: string): EngineCopy | null {
  const hand = /^hand:(\d+)$/.exec(rowKey)?.[1];
  return useCopies((s) => (hand ? (s.copies?.find((c) => String(c.hand) === hand) ?? null) : null));
}

/** The picked agent's landing, when its copy has one; else `children`, the agent's own card. */
export function LandingCard({ rowKey, children }: { rowKey: string; children: ReactNode }) {
  const copy = useCopyOf(rowKey);
  const landingNow = useCopies((s) => s.busy?.what === "land" && s.busy.copy === copy?.copy);
  const entry = useCopies((s) => (copy ? s.log.findLast((e) => e.copy === copy.copy) : undefined));
  if (!copy || (!landingNow && !entry)) return <>{children}</>;
  return <Landing copy={copy} entry={landingNow ? null : (entry ?? null)} />;
}

/** The state in a word, at the head's right. */
function stateOf(tx: Tx, entry: EngineLanding | null): { word: string; state: string } {
  if (!entry) return { word: tx("Landing"), state: "now" };
  if (entry.undone) return { word: tx("Taken back"), state: "back" };
  return entry.verdict === "landed" ? { word: tx("Landed"), state: "landed" } : { word: tx("Held"), state: "held" };
}

function Landing({ copy, entry }: { copy: EngineCopy; entry: EngineLanding | null }) {
  const tx = useTx();
  const heard = useCopies((s) => (entry ? s.heard[entry.n] : undefined));
  const busy = useCopies((s) => s.busy);
  const latest = useCopies((s) => s.log.findLast((e) => e.verdict === "landed" && !e.undone));
  const cells = entry ? entryCells(entry, heard) : runningCells();
  const state = stateOf(tx, entry);
  const said = (copy.says ?? []).join(", ");
  const who = copy.who ?? copy.copy;
  const sentence = !entry
    ? said
      ? tx`It said it changes ${said}; the run is held to everything else, checkpoint by checkpoint.`
      : tx("It said it changes nothing; the run is held to all of it, checkpoint by checkpoint.")
    : entry.undone
      ? tx("Taken back: every file it wrote is as it was before.")
      : entry.verdict === "landed"
        ? tx("Landed. Each other copy plays it once it is put on what has landed.")
        : null;
  const where = entry ? entryWords(entry).short : "";
  const standing = entry !== null && entry === latest && entry.change !== null && entry.change !== undefined;
  const again = entry?.verdict === "held" && (copy.files ?? []).length > 0;
  return (
    <div className={own.card} role="region" aria-label={tx`${who}, landing`} data-testid="landing-card">
      <div className={own.head}>
        <b>{who}</b>
        <span className={own.about}>{copy.about}</span>
        <span className={own.state} data-state={state.state}>
          {state.word}
        </span>
      </div>
      {cells.map((cell) => (
        <Stage key={cell.name} cell={cell} />
      ))}
      {sentence !== null ? (
        <p className={own.say} data-state={state.state}>
          {sentence}
        </p>
      ) : (
        // Held: where, in the product's words; the engine's own sentence behind Why.
        <div className={own.say} data-state={state.state}>
          <Explained why={entry?.line ? whyOf(entry.line) : null}>{tx`Held: ${where}.`}</Explained>
        </div>
      )}
      <Lines copy={copy} landing={entry?.verdict === "landed" ? entry.landing : null} />
      {(standing || again) && (
        <div className={own.foot}>
          <span />
          {standing && (
            <button type="button" disabled={busy !== null} onClick={() => void undoLanding(entry)}>
              {tx("Take it back")}
            </button>
          )}
          {again && (
            <button type="button" disabled={busy !== null} onClick={() => void landCopy(copy)}>
              {tx("Land again")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** One stage: its sign, its name, and the engine's line for it at the right. */
function Stage({ cell }: { cell: Cell }) {
  return (
    <div className={own.stage} data-stage={cell.name} data-state={cell.state}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {cell.state === "ok" && (
          <>
            <circle cx="8" cy="8" r="6" />
            <path d="M5.4 8.2l1.8 1.8 3.4-3.6" />
          </>
        )}
        {cell.state === "no" && (
          <>
            <circle cx="8" cy="8" r="6" />
            <path d="M6 6l4 4M10 6l-4 4" />
          </>
        )}
        {cell.state === "run" && <path d="M8 2a6 6 0 1 1-6 6" />}
      </svg>
      <b>{stageName(cell.name)}</b>
      <span>{cell.line ?? ""}</span>
    </div>
  );
}

/**
 * The change's lines, as the frame draws them under the sentence: each file's hunks, a line taken
 * out dimmed on the darker ground, a line added on the card's, the line's number at the left.
 */
function Lines({ copy, landing }: { copy: EngineCopy; landing: number | null | undefined }) {
  const tx = useTx();
  const said = useCopies((s) => s.diffs[diffKey(copy, landing)]);
  // Asked when not known yet: a new copy, landing or change, or once the kept answers are let go.
  useEffect(() => {
    if (said === undefined) void readDiff(copy, landing);
  }, [copy, landing, said]);
  if (said === undefined) return null;
  if (said === null)
    return (
      <p className={own.waits} data-testid="landing-lines-wait">
        {tx("The lines it changed show here once the engine gives them.")}
      </p>
    );
  // Refused: a landing whose texts the engine keeps no more (E0551), or another refusal, its sentence the title.
  if (typeof said === "string")
    return (
      <p className={own.waits} data-testid="landing-lines-gone" title={whyOf(said)}>
        {/^E0551\b/.test(said) ? tx("Its lines are not kept any more.") : tx("The engine did not give its lines.")}
      </p>
    );
  return (
    <div className={own.lines} data-testid="landing-lines">
      {said.undone && <p className={own.waits}>{tx("Taken back since: these are the lines it wrote.")}</p>}
      {(said.files ?? []).map((file) => (
        <File key={file.path} file={file} many={(said.files ?? []).length > 1} />
      ))}
      {said.truncated && <p className={own.waits}>{tx("More lines changed than are shown.")}</p>}
    </div>
  );
}

function File({ file, many }: { file: EngineDiffFile; many: boolean }) {
  const tx = useTx();
  const path = file.path;
  return (
    <>
      {(many || file.binary) && <p className={own.file}>{file.binary ? tx`${path}, not text` : path}</p>}
      {(file.hunks ?? []).flatMap((hunk) => {
        let old = hunk.old_from;
        let now = hunk.new_from;
        return (hunk.lines ?? []).map((line, i) => {
          const at = line.op === "-" ? old++ : line.op === "+" ? now++ : (old++, now++);
          return (
            <div
              key={`${hunk.old_from}-${i}`}
              className={own.line}
              data-op={line.op === "+" ? "add" : line.op === "-" ? "del" : "same"}
            >
              <i>{at}</i>
              <u>{line.op === " " ? "" : line.op === "-" ? "−" : "+"}</u>
              <span>
                {line.text}
                {line.cut && (
                  <b className={own.cut} title={tx("The engine cut this line short.")}>
                    …
                  </b>
                )}
              </span>
            </div>
          );
        });
      })}
    </>
  );
}
