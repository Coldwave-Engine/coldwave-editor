import type { AgentEntry, AgentTask } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui";
import { useChromeFilter } from "@/workbench/chromeFilter";
import clsx from "clsx";
import { createContext, memo, useContext, type ReactNode } from "react";
import { formatDuration } from "../conversation";
import { Markdown } from "../Markdown";
import styles from "../Session.module.css";
import { summarizeWork, workParts, type WorkSummary } from "../timeline";
import {
  EntryPresentation,
  liveTool,
  sameRow,
  type ConversationRow,
  type IndexedEntry,
  type ProcessRow,
  type ToolEntryData,
  type TurnRow,
} from "./conversationRows";
import { Fold } from "./Folds";
import { commandTitle, samePropsExcept, shortTitle } from "./shared";
import { refusalRuns } from "./planRefusal";
import { AnswersBelow, TurnAnswers } from "./EngineAnswer";
import { ThoughtEntry, thoughtPreview, ToolEntry } from "./toolEntries";

/** "Edited 2 files · Ran 3 commands": what a run of work did; "Reasoning" when it only thought. */
function workSummaryText(work: WorkSummary, tx: ReturnType<typeof useTx>, toolCalls: number): string[] {
  const parts = workParts(work).map((p) => tx(p.text).replace("{count}", String(p.count)));
  if (!parts.length && toolCalls) parts.push(`${toolCalls} ${tx(toolCalls === 1 ? "tool call" : "tool calls")}`);
  if (!parts.length && work.thoughts) parts.push(tx("Reasoning"));
  return parts;
}

/** A turn's time as a clock: 0:42, 12:05, 1:02:09. */
export function turnClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/**
 * Renders the rows inside an open turn; the stream owns what a row needs (`Stream`). `nested`
 * says the row sits inside a fold, where a run of work is drawn open, without a fold of its own.
 */
export const RowRenderer = createContext<(row: ConversationRow, nested?: boolean) => ReactNode>(() => null);

/** A finished turn's work, opened: its rows, painted only while the turn is open. */
function TurnBody({ row, offset }: { row: TurnRow; offset: number }) {
  const renderRow = useContext(RowRenderer);
  return (
    <div className={styles.turnBody}>
      {row.rows.map((inner) => (
        <div key={inner.index + offset} className={styles.conversationRow}>
          {renderRow(inner, true)}
        </div>
      ))}
    </div>
  );
}

interface TurnFoldProps {
  row: TurnRow;
  /** What the conversation's indexes are shifted by since it opened (earlier history prepended). */
  offset: number;
  entries: readonly AgentEntry[];
  presentation?: EntryPresentation;
}

/** A finished turn's work, folded under its message: one line saying what it did and for how long. */
export const TurnFold = memo(
  function TurnFold({ row, entries, presentation, offset }: TurnFoldProps) {
    const tx = useTx();
    const { turn } = row;
    const workEntries = entries.slice(turn.user + 1, turn.reply);
    const work = summarizeWork(workEntries);
    const parts = workSummaryText(work, tx, workEntries.filter((entry) => entry.type === "tool").length);
    const messages = workEntries.filter(
      (entry, index) => entry.type === "agent" && presentation?.[turn.user + 1 + index] !== "activity",
    ).length;
    const updates = workEntries.filter(
      (entry, index) => entry.type === "agent" && presentation?.[turn.user + 1 + index] === "activity",
    ).length;
    if (messages)
      parts.push(tx(messages === 1 ? "1 message" : "{count} messages").replace("{count}", String(messages)));
    if (updates) {
      if (!parts.length) parts.push(tx("Activity"));
      parts.push(tx(updates === 1 ? "1 update" : "{count} updates").replace("{count}", String(updates)));
    }
    const took = turn.sentMs != null && turn.doneMs != null ? formatDuration(turn.doneMs - turn.sentMs) : null;
    // Where the layout asks, the work is its steps and the turn's time, as a clock: "4 steps · 0:42".
    const inSteps = useChromeFilter((s) => s.filter?.conversation?.foldSteps === true);
    const steps = workEntries.filter((entry) => entry.type === "tool").length;
    if (inSteps && steps > 0) {
      const counted = steps === 1 ? tx("1 step") : tx("{count} steps").replace("{count}", String(steps));
      const time = turn.sentMs != null && turn.doneMs != null ? turnClock(turn.doneMs - turn.sentMs) : null;
      return (
        <>
          <Fold
            id={`turn:${turn.user + offset}`}
            className={clsx(styles.turnFold, styles.process, styles.stepsFold)}
            summary={
              <summary className={styles.processSummary} data-steps={steps}>
                <span className={styles.processParts}>{time ? `${counted} · ${time}` : counted}</span>
                <Icon name="chevron-right" size={12} className={styles.processChevron} />
              </summary>
            }
          >
            <AnswersBelow.Provider value>
              <TurnBody row={row} offset={offset} />
            </AnswersBelow.Provider>
          </Fold>
          {/* The engine's proof, profile and verdict stay in view under the fold (EngineAnswer.tsx). */}
          <TurnAnswers entries={workEntries} />
        </>
      );
    }
    return (
      <Fold
        id={`turn:${turn.user + offset}`}
        className={clsx(styles.turnFold, styles.process)}
        summary={
          <summary className={styles.processSummary}>
            <Icon name="chevron-right" size={12} className={styles.processChevron} />
            <span className={styles.processParts}>{parts.join(" · ")}</span>
            {work.added > 0 && <span className={styles.added}>+{work.added}</span>}
            {work.removed > 0 && <span className={styles.removed}>−{work.removed}</span>}
            {took && <span className={styles.muted}>{took}</span>}
          </summary>
        }
      >
        <TurnBody row={row} offset={offset} />
      </Fold>
    );
  },
  // The whole conversation's entries are rebuilt with every chunk; the turn's own are the ones its
  // rows paint, between its message and its reply, and `sameRow` has compared those.
  (a, b) => sameRow(a.row, b.row) && a.offset === b.offset && a.presentation === b.presentation,
);

interface ProcessRunProps {
  row: ProcessRow;
  offset: number;
  nested?: boolean;
  labels?: Record<number, string>;
  task: AgentTask;
  lastIndex: number;
  busy: boolean;
  /** How long each finished thought took, by entry index. */
  thinking: ReadonlyMap<number, number> | null;
  onDiagramDrawn: () => void;
}

/** Whether the run holds what the agent is doing right now. */
const holdsLive = ({ row, busy, lastIndex }: ProcessRunProps) =>
  busy && row.entries.some(({ index }) => index === lastIndex);

/** The rows, the thought durations and the last entry are rebuilt with every chunk: compare what the run paints. */
const sameRun = samePropsExcept<ProcessRunProps>({
  row: (a, b) => sameRow(a.row, b.row),
  busy: () => true,
  lastIndex: (a, b) => holdsLive(a) === holdsLive(b),
  thinking: (a, b) =>
    a.row.entries.every(
      ({ index, entry }) => entry.type !== "thought" || a.thinking?.get(index) === b.thinking?.get(index),
    ),
});

/** Reasoning and tool calls between messages, folded into one row. */
export const ProcessRun = memo(function ProcessRun({
  row,
  offset,
  task,
  lastIndex,
  busy,
  thinking,
  onDiagramDrawn,
  nested = false,
  labels,
}: ProcessRunProps) {
  const tx = useTx();
  const tools = row.entries.filter(
    (item): item is IndexedEntry & { entry: ToolEntryData } => item.entry.type === "tool",
  );
  const work = summarizeWork(row.entries.map(({ entry }) => entry));
  const { added, removed } = work;
  const working = busy && row.entries.some(({ index }) => index === lastIndex);
  const parts = workSummaryText(work, tx, tools.length);
  const updates = row.entries.filter(({ entry }) => entry.type === "agent").length;
  if (updates) {
    if (!parts.length) parts.push(tx("Activity"));
    parts.push(tx(updates === 1 ? "1 update" : "{count} updates").replace("{count}", String(updates)));
  }
  if (!parts.length) parts.push(tx("Activity"));
  // What the run is doing now: the call still running, or the reasoning it ends with.
  const live = [...tools].reverse().find(({ entry }) => liveTool(entry))?.entry;
  const last = row.entries.at(-1)!.entry;
  const current = live
    ? live.kind === "execute"
      ? commandTitle(task, live.title || live.kind).title
      : shortTitle(task, live.title || live.kind)
    : working && last.type === "thought"
      ? tx("Thinking")
      : working && last.type === "agent"
        ? thoughtPreview(last.text)
        : null;
  // In a game's conversation a planning agent's refusals in a row are one line (planRefusal.ts).
  const inSteps = useChromeFilter((s) => s.filter?.conversation?.foldSteps === true);
  const refusals = inSteps
    ? refusalRuns(row.entries.map(({ entry }) => (entry.type === "tool" ? entry.output : null)))
    : null;
  const content = (
    <div className={clsx(styles.processBody, nested && styles.processBodyFlat)}>
      {row.entries.map(({ index, entry }, i) =>
        entry.type === "tool" ? (
          refusals?.[i]?.length === 0 ? null : (
            <ToolEntry key={index + offset} task={task} entry={entry} refusals={refusals?.[i] ?? undefined} />
          )
        ) : entry.type === "thought" ? (
          <ThoughtEntry
            key={index + offset}
            task={task}
            text={entry.text}
            took={thinking?.get(index) ?? null}
            working={busy && index === lastIndex}
            onDiagramDrawn={onDiagramDrawn}
          />
        ) : entry.type === "agent" ? (
          <ActivityEntry
            key={index + offset}
            text={entry.text}
            label={labels?.[index]}
            task={task}
            onDiagramDrawn={onDiagramDrawn}
          />
        ) : null,
      )}
    </div>
  );
  if (nested) return content;
  // In a game's conversation the run is counted in steps, as a turn is ("5 steps ›", F6).
  const steps = inSteps && tools.length > 0;
  if (steps)
    return (
      <>
        <Fold
          id={`run:${row.index + offset}`}
          className={clsx(styles.processRun, styles.process, styles.stepsFold)}
          summary={
            <summary className={styles.processSummary} data-steps={tools.length}>
              <span className={clsx(styles.processParts, (working || live) && styles.shimmer)}>
                {tools.length === 1 ? tx("1 step") : tx("{count} steps").replace("{count}", String(tools.length))}
              </span>
              <Icon name="chevron-right" size={12} className={styles.processChevron} />
            </summary>
          }
        >
          <AnswersBelow.Provider value>{content}</AnswersBelow.Provider>
        </Fold>
        {/* The engine's proof, profile and verdict stay in view under the fold (EngineAnswer.tsx). */}
        <TurnAnswers entries={row.entries.map(({ entry }) => entry)} />
      </>
    );
  return (
    <Fold
      id={`run:${row.index + offset}`}
      className={clsx(styles.processRun, styles.process)}
      summary={
        <summary className={styles.processSummary}>
          <Icon name="chevron-right" size={12} className={styles.processChevron} />
          <span className={clsx(styles.processParts, (working || live) && !current && styles.shimmer)}>
            {parts.join(" · ")}
          </span>
          {added > 0 && <span className={styles.added}>+{added}</span>}
          {removed > 0 && <span className={styles.removed}>−{removed}</span>}
          {current && <span className={clsx(styles.processCurrent, styles.shimmer)}>{current}</span>}
        </summary>
      }
    >
      {content}
    </Fold>
  );
}, sameRun);

export function ActivityEntry({
  text,
  label,
  at,
  task,
  onDiagramDrawn,
}: {
  text: string;
  label?: string;
  at?: string;
  task: AgentTask;
  onDiagramDrawn: () => void;
}) {
  const preview = (label || thoughtPreview(text)).slice(0, 140);
  const detailed = text.trim() !== preview;
  const summary = (
    <>
      <Icon name="clock" size={12} />
      <span>{preview}</span>
      {at && (
        <time className={styles.muted} dateTime={at} title={at}>
          {new Date(at).toLocaleString()}
        </time>
      )}
    </>
  );
  if (!detailed) return <div className={styles.activityLine}>{summary}</div>;
  return (
    <details className={styles.activityDetail}>
      <summary className={styles.activityLine}>
        {summary}
        <Icon name="chevron-right" size={11} className={styles.processChevron} />
      </summary>
      <div className={styles.activityText}>
        <Markdown text={text} cwd={task.cwd} onDiagramDrawn={onDiagramDrawn} />
      </div>
    </details>
  );
}
