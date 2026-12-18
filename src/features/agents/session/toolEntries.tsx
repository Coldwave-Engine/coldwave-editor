import type { AgentEntry, AgentTask } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { basename } from "@/platform/project";
import { Icon, IconButton, Spinner, T } from "@/ui";
import clsx from "clsx";
import { memo, useLayoutEffect } from "react";
import { AgentReply } from "../AgentReply";
import styles from "../Session.module.css";
import { useAgentSettings } from "../agentSettings";
import { formatDuration } from "../conversation";
import { Markdown, openPathLink } from "../Markdown";
import { subagentTitle, subagentWorking, type SubagentEntry } from "../model";
import { useRevealedText } from "../reveal";
import { toolDuration, toolRun } from "../timeline";
import { cancelTask } from "../store";
import { openChangeDiff } from "./ChangesTab";
import { Fold } from "./Folds";
import { liveTool } from "./conversationRows";
import { StepPlace } from "./StepPlace";
import { isShellStep, ShellStep } from "./ShellStep";
import { engineStepTitle, engineTool } from "./engineSteps";
import { engineAnswer } from "./engineAnswers";
import { StepAnswer } from "./EngineAnswer";
import { planRefusal, refusalWords, type Refusal } from "./planRefusal";
import refusal from "./Refusal.module.css";
import { useChromeFilter } from "@/workbench/chromeFilter";
import { commandTitle, shortTitle, useNow } from "./shared";

/** A location as the agent reported it: absolute on any platform, or relative to the task's folder. */
const isAbsolute = (path: string) => path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");

const TOOL_ICONS: Record<string, string> = {
  read: "file",
  edit: "edit",
  delete: "minus",
  move: "edit",
  search: "search",
  execute: "terminal",
  fetch: "web",
  think: "todo",
};

/** The first line of reasoning, without its Markdown emphasis: what a folded thought was about. */
export function thoughtPreview(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line
    .replace(/^\s*(#+\s*|[-*]\s+)?/, "")
    .replace(/[*_`]+/g, "")
    .trim();
}

/** The agent's reasoning: open while it streams, folded after, as Settings › Agents › Chat says. */
export function ThoughtEntry({
  task,
  text,
  took,
  working,
  onDiagramDrawn,
}: {
  task: AgentTask;
  text: string;
  /** How long the finished thought took, when its times are known. */
  took: number | null;
  working: boolean;
  onDiagramDrawn: () => void;
}) {
  const { thinking, smoothText } = useAgentSettings();
  const open = thinking === "expanded" || (thinking === "auto" && working);
  // Streaming reasoning in view is revealed at the reply's pace; folded, nothing is painted.
  const shown = useRevealedText(text, working && smoothText && open);
  useLayoutEffect(() => {
    if (working && open) onDiagramDrawn();
  }, [shown, working, open, onDiagramDrawn]);
  return (
    <div className={clsx(styles.process, styles.thoughtEntry)}>
      <Fold
        className={clsx(styles.thought, thinking === "auto" && working && styles.thoughtLive)}
        open={open}
        summary={
          <summary>
            <Icon name="chevron-right" size={12} className={styles.thoughtChevron} />
            {working ? (
              <span className={styles.shimmer}>
                <T>Thinking</T>
              </span>
            ) : (
              <span className={styles.thoughtPreview}>{thoughtPreview(text) || <T>Reasoning</T>}</span>
            )}
            {!working && took != null && took >= 1000 && (
              <span className={styles.thoughtTook}>{formatDuration(took)}</span>
            )}
          </summary>
        }
      >
        <div className={styles.thoughtBody}>
          <Markdown text={shown} cwd={task.cwd} onDiagramDrawn={onDiagramDrawn} />
        </div>
      </Fold>
    </div>
  );
}

export const ToolEntry = memo(function ToolEntry({
  task,
  entry,
  refusals,
}: {
  task: AgentTask;
  entry: Extract<AgentEntry, { type: "tool" }>;
  /** In a game's conversation, the refusals in a row this step's line stands for (planRefusal.ts). */
  refusals?: readonly Refusal[];
}) {
  const { expandToolOutput } = useAgentSettings();
  const tx = useTx();
  const live = liveTool(entry);
  const took = toolDuration(entry);
  const run = entry.kind === "execute" ? toolRun(entry) : null;
  // In a game's conversation a planning agent's refused step says what it tried, in words, with
  // a red x for its kind and, where its place would be, the mode that refused it; no state.
  const inGame = useChromeFilter((s) => s.filter?.conversation?.foldSteps === true);
  const refused = inGame ? planRefusal(entry.output) : null;
  const tried = refused === null ? null : (refusals ?? [refused]);
  // There our engine's tools are named as acts (engineSteps.ts); the tool's own name is in the fold.
  const engine = inGame ? engineTool(entry.title) : null;
  // Commands lose the `cd <dir> &&` agents start them with; another folder shows as a tag.
  // The structured command, when the agent sent one, names what ran better than a generic title ("Run command").
  const commandText = entry.kind === "execute" ? entry.command?.trim() || run?.command || null : null;
  const fullTitle = commandText ?? (entry.title || entry.kind);
  const command = entry.kind === "execute" ? commandTitle(task, fullTitle) : null;
  const dir = tried || engine ? null : (command?.dir ?? null);
  const title = tried
    ? refusalWords(tried, tx)
    : engine
      ? engineStepTitle(engine, tx)
      : (command?.title ?? shortTitle(task, entry.title || entry.kind));
  // A title that already names the file ("Read pom.xml") needs no second link to it.
  const links =
    entry.kind === "execute" ? [] : entry.locations.slice(0, 3).filter((path) => !title.includes(basename(path)));
  const head = (
    <>
      <Icon
        name={tried ? "close" : (TOOL_ICONS[entry.kind] ?? "run")}
        size={14}
        className={clsx(styles.toolKindIcon, tried && refusal.mark)}
      />
      {dir && (
        <span className={styles.toolDir} title={dir}>
          {basename(dir)}
        </span>
      )}
      {/* In a game the call at work is marked by its title (Session.module.css turns its mark there). */}
      <span className={clsx(styles.toolTitle, inGame && live && styles.shimmer)} title={fullTitle}>
        {title}
      </span>
      {links.map((path) => (
        <button
          key={path}
          type="button"
          className={styles.toolPath}
          title={path}
          onClick={(e) => {
            e.preventDefault();
            openPathLink({
              path: isAbsolute(path) ? path : `${task.cwd}/${path}`,
            });
          }}
        >
          {basename(path)}
        </button>
      ))}
      {entry.diffs.map((d) => (
        <button
          key={d.path}
          type="button"
          className={styles.toolDiff}
          title={d.path}
          onClick={(e) => {
            e.preventDefault();
            void openChangeDiff(task, d.path);
          }}
        >
          <span className={styles.added}>+{d.added}</span> <span className={styles.removed}>−{d.removed}</span>
        </button>
      ))}
      <StepPlace entry={entry} />
      {tried && <span className={refusal.mode}>{tx("Plans only")}</span>}
      {run?.exitCode != null && run.exitCode !== 0 && (
        <span className={styles.exitCode} title={tx("Exit code")}>
          {run.exitCode}
        </span>
      )}
      {!tried && (
        <span className={styles.toolState}>
          {took != null && <span className={styles.muted}>{formatDuration(took)}</span>}
          {live ? (
            <Spinner size={11} />
          ) : (
            <Icon
              name={entry.status === "failed" ? "error" : "check"}
              size={12}
              label={entry.status === "failed" ? "Failed" : "Done"}
            />
          )}
        </span>
      )}
    </>
  );
  // In a game a "!" command is the person's step: its own row, its last lines when opened (ShellStep.tsx).
  if (inGame && isShellStep(entry)) return <ShellStep entry={entry} />;
  const className = clsx(styles.process, styles.toolEntry);
  // In a game's conversation a step does not fold (the frame's steps under a fold): what it
  // called and what came back are its title.
  // There the engine's proof, profile and verdict are cards under their step (EngineAnswer.tsx).
  const answer = engine && !live ? engineAnswer(engine, entry.output) : null;
  if (!entry.output || inGame)
    return (
      <div className={className}>
        <div
          className={styles.tool}
          title={inGame && !answer ? [entry.title, entry.output].filter(Boolean).join("\n") : undefined}
        >
          <span className={styles.toolChevronSpacer} aria-hidden="true" />
          {head}
        </div>
        <StepAnswer id={entry.id} answer={answer} />
      </div>
    );
  return (
    <div className={className}>
      <Fold
        className={styles.toolDetails}
        open={live || expandToolOutput}
        // A `!` command the user ran from the composer: its output is what they asked for.
        defaultOpen={entry.id.startsWith("shell-")}
        summary={
          <summary className={styles.tool}>
            <Icon name="chevron-right" size={12} className={styles.toolChevron} />
            {head}
          </summary>
        }
      >
        {commandText ? (
          <div className={styles.terminalBlock}>
            <pre className={styles.terminalCommand}>
              <span className={styles.prompt}>$</span> {commandText}
            </pre>
            {run?.output && <pre className={styles.terminalOutput}>{run.output}</pre>}
          </div>
        ) : (
          <pre className={styles.output}>{entry.output}</pre>
        )}
      </Fold>
    </div>
  );
});

function SubagentStatusIcon({ status }: { status: SubagentEntry["status"] }) {
  switch (status) {
    case "running":
      return <Spinner size={11} />;
    case "needsInput":
      return <Icon name="warning" size={13} label="Needs input" />;
    case "done":
      return <Icon name="check" size={13} className={styles.done} label="Done" />;
    case "cancelled":
      return <Icon name="minus" size={13} className={styles.muted} label="Stopped" />;
    case "failed":
      return <Icon name="close" size={13} className={styles.removed} label="Failed" />;
  }
}

/** A subagent in its parent's conversation: what it does, its latest step, what it was asked and answered. */
export function SubagentCard({
  task,
  entry,
  onOpen,
  onDiagramDrawn,
}: {
  task: AgentTask;
  entry: SubagentEntry;
  onOpen: () => void;
  onDiagramDrawn: () => void;
}) {
  const tx = useTx();
  const working = subagentWorking(entry.status);
  const now = useNow(working ? 1000 : 60_000);
  const time = entry.startedMs == null ? null : (entry.endedMs ?? now) - entry.startedMs;
  const title = subagentTitle(entry);
  return (
    <div className={styles.subagent}>
      <div className={styles.subagentHead}>
        <button
          type="button"
          className={styles.subagentOpen}
          onClick={onOpen}
          title={tx("Open the subagent's conversation")}
        >
          <SubagentStatusIcon status={entry.status} />
          <Icon name="toolwindow-agents" size={14} className={styles.muted} />
          <span className={styles.subagentTitle}>{title}</span>
          {entry.description && entry.description !== title && (
            <span className={styles.subagentDescription}>{entry.description}</span>
          )}
          <span className={styles.subagentMeta}>
            {[
              entry.tools > 0 && `${entry.tools} ${tx(entry.tools === 1 ? "tool call" : "tool calls")}`,
              time != null && formatDuration(Math.max(0, time)),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <Icon name="chevron-right" size={12} className={styles.muted} />
        </button>
        {working && entry.cancellable && (
          <IconButton
            icon="stop"
            title="Stop Subagent"
            size="small"
            onClick={() => void cancelTask(task.id, entry.id)}
          />
        )}
      </div>
      {working && entry.activity && (
        <div className={styles.subagentActivity} title={entry.activity}>
          {shortTitle(task, entry.activity)}
        </div>
      )}
      {entry.error && (
        <div className={styles.error} role="alert">
          <Icon name="error" size={14} />
          <span>{entry.error}</span>
        </div>
      )}
      {entry.prompt && (
        <Fold
          className={styles.subagentSection}
          summary={
            <summary>
              <T>Task</T>
            </summary>
          }
        >
          <div className={styles.thoughtText}>{entry.prompt}</div>
        </Fold>
      )}
      {entry.reply && (
        <Fold
          className={styles.subagentSection}
          summary={
            <summary>
              <T>Result</T>
            </summary>
          }
        >
          <div className={styles.subagentReply}>
            <AgentReply text={entry.reply} cwd={task.cwd} task={task} onDiagramDrawn={onDiagramDrawn} />
          </div>
        </Fold>
      )}
    </div>
  );
}

/** The subagents of the conversation still at work, to look in on. */
export function WorkingSubagents({ entries, onOpen }: { entries: AgentEntry[] | null; onOpen: (id: string) => void }) {
  const tx = useTx();
  const working = (entries ?? []).filter((e): e is SubagentEntry => e.type === "subagent" && subagentWorking(e.status));
  if (!working.length) return null;
  return (
    <div className={styles.subagentStrip} aria-label={tx("Subagents at work")}>
      {working.map((e) => (
        <button
          key={e.id}
          type="button"
          className={styles.subagentChip}
          onClick={() => onOpen(e.id)}
          title={e.activity ?? undefined}
        >
          <SubagentStatusIcon status={e.status} />
          <span className={styles.subagentChipTitle}>{subagentTitle(e)}</span>
        </button>
      ))}
    </div>
  );
}
