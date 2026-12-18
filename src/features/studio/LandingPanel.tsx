/**
 * The dock's Landing tab (agents frame 7): the change landing now, and what landed and was held
 * today, each row who, what it is about, its files, the seven cells of its test and the word at its
 * end. Everything is the engine's own answer (r198: `copy.land`, `copy.landed`, `change.test`,
 * `project.undo`): the cells are its stages (landing.ts), the word who landed it or why it was held.
 * One copy lands when the person lands it: the line that orders them and runs by itself is not
 * drawn, since this engine keeps none.
 */
import { useEffect } from "react";
import type { EngineCopy, EngineLanding } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { readCopies, undoLanding, useCopies } from "./copies";
import { whyOf } from "./copyWords";
import {
  changedWords,
  entryCells,
  headWords,
  linesWords,
  runningCells,
  stageName,
  todaysEntries,
  verdictWords,
  type Cell,
} from "./landing";
import { useParty } from "./party";
import own from "./LandingPanel.module.css";

/** A landing's clock time, in the locale's hours and minutes. */
export const clockOf = (at: number | null | undefined) =>
  at === null || at === undefined
    ? ""
    : new Date(at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

/** A cell's title: its stage, and the engine's line for it, or that it did not run or has no budget. */
function titleOf(tx: ReturnType<typeof useTx>, cell: Cell): string {
  const stage = stageName(cell.name);
  if (cell.state !== "none") return `${stage}: ${cell.line ?? ""}`;
  return cell.name === "budget" ? tx`${stage}: no budget to hold it to` : tx`${stage}: not run`;
}

/** The seven cells of a test, each titled with its stage and the engine's line for it. */
export function Cells({ cells }: { cells: Cell[] }) {
  const tx = useTx();
  return (
    <span className={own.cells} data-cells={cells.map((c) => c.state).join(" ")}>
      {cells.map((cell) => (
        <i key={cell.name} data-state={cell.state} title={titleOf(tx, cell)} />
      ))}
    </span>
  );
}

/** Who: a press picks the copy's agent in Party, so its card is the right pane's; a copy with no hand is a name. */
function Who({ name, hand }: { name: string; hand: number | null | undefined }) {
  if (hand === null || hand === undefined) return <b>{name}</b>;
  return (
    <button
      type="button"
      className={own.who}
      onClick={() => useParty.setState({ tab: "party", picked: `hand:${hand}` })}
    >
      {name}
    </button>
  );
}

export function LandingPanel() {
  const tx = useTx();
  const copies = useCopies((s) => s.copies);
  const log = useCopies((s) => s.log);
  const landing = useCopies((s) => s.landing);
  const busy = useCopies((s) => s.busy);
  // Asked while the panel shows, as Party asks (copy.list: 0.13 ms in the engine, 1.4 KB).
  useEffect(() => {
    const timer = setInterval(() => void readCopies(), 1000);
    return () => clearInterval(timer);
  }, []);
  const now = busy?.what === "land" ? copies?.find((c) => c.copy === busy.copy) : undefined;
  const today = todaysEntries(log);
  const latest = [...log].reverse().find((e) => e.verdict === "landed" && !e.undone);
  return (
    <div className={own.panel} data-testid="studio-landing">
      <div className={own.head}>
        <b>{tx("Landing")}</b>
        <span>{tx("each change on top of what has landed; it lands only if it differs only where it said")}</span>
        <span className={own.mono} data-testid="landing-count">
          {headWords(landing, today.length)}
        </span>
      </div>
      {now ? (
        <NowRow copy={now} />
      ) : (
        <p className={own.quiet} data-testid="landing-quiet">
          {tx("Each copy lands when you land it.")}
        </p>
      )}
      <p className={own.section}>{tx("Landed and held today")}</p>
      {today.length === 0 && (
        <p className={own.quiet}>
          {log.length > 0 ? tx`Nothing landed or held today; landing ${landing} is the last.` : tx("Nothing yet.")}
        </p>
      )}
      {today.map((entry) => (
        <EntryRow key={entry.n} entry={entry} latest={entry === latest} />
      ))}
    </div>
  );
}

/** The change landing now: its test is under way, the first stage first. */
function NowRow({ copy }: { copy: EngineCopy }) {
  const tx = useTx();
  return (
    <div className={own.row} data-row="now" data-copy={copy.copy}>
      <span className={own.landing}>{tx("Landing")}</span>
      <Who name={copy.who ?? copy.copy} hand={copy.hand} />
      <span>{copy.about}</span>
      <span className={own.mono}>{changedWords(copy.files)}</span>
      <Cells cells={runningCells()} />
      <span className={own.end}>{tx("testing")}</span>
    </div>
  );
}

/** One entry of today's log: when, who, what, its files, its cells, and its word; Undo on the last that stands. */
function EntryRow({ entry, latest }: { entry: EngineLanding; latest: boolean }) {
  const tx = useTx();
  const heard = useCopies((s) => s.heard[entry.n]);
  // The lines added and taken out are known only of a landing this editor asked for.
  const counted = useCopies((s) => s.counted[entry.n]);
  const undone = useCopies((s) => s.undone[entry.n]);
  const busy = useCopies((s) => s.busy);
  const hand = useCopies((s) => s.copies?.find((c) => c.copy === entry.copy)?.hand);
  const verdict = verdictWords(entry);
  const standing = latest && entry.change !== null && entry.change !== undefined;
  const refused = undone?.state === "refused" ? undone : null;
  return (
    <div
      className={own.row}
      data-entry={entry.n}
      data-verdict={verdict.state}
      title={entry.line ? whyOf(entry.line) : undefined}
    >
      <span className={own.mono}>{clockOf(entry.at)}</span>
      <Who name={entry.who ?? entry.copy} hand={hand} />
      <span>{entry.about}</span>
      <span className={own.mono}>{counted ? changedWords(counted) : linesWords(entry.files)}</span>
      <Cells cells={entryCells(entry, heard)} />
      <span className={own.end} data-state={refused ? "held" : verdict.state}>
        <span className={own.said}>{refused ? refused.short || refused.word : verdict.word}</span>
        {standing && (
          <button type="button" className={own.undo} disabled={busy !== null} onClick={() => void undoLanding(entry)}>
            {tx("Undo")}
          </button>
        )}
      </span>
    </div>
  );
}
