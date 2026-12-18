/**
 * A "!" command in a game's conversation (agents frame R8): a step like any other, the person's
 * and not the agent's. Its state at the left (working, done, failed), the command in mono, and at
 * the right who ran it, its exit code and its time. Pressed, it opens on its last lines in a code
 * well, the lines before it counted, with Show all; a failed one is red with its exit code, and
 * opens by itself. The host
 * writes it (`shell-` steps, ide-agent's shell): its title "! command", its output the command's,
 * ending "Exit code N" when it failed.
 */
import type { AgentEntry } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Icon, Spinner } from "@/ui";
import { useState } from "react";
import { formatDuration } from "../conversation";
import { toolDuration } from "../timeline";
import styles from "./ShellStep.module.css";

type ToolEntry = Extract<AgentEntry, { type: "tool" }>;

/** The lines a step opens on before Show all. */
export const LAST_LINES = 8;

/** A `!` step's command, its output's lines and its exit code, as the host wrote them. */
export function shellOf(entry: Pick<ToolEntry, "title" | "output" | "status">): {
  command: string;
  lines: string[];
  code: number | null;
} {
  const command = entry.title.replace(/^!\s*/, "");
  const lines = (entry.output ?? "").replace(/\s+$/, "").split("\n");
  const end = /^Exit code (-?\d+)$/.exec(lines.at(-1) ?? "");
  if (end) lines.pop();
  const code = end ? Number(end[1]) : entry.status === "completed" ? 0 : null;
  return { command, lines: lines.length === 1 && lines[0] === "" ? [] : lines, code };
}

/** Whether a step is a `!` command the person ran from the composer. */
export const isShellStep = (entry: Pick<ToolEntry, "id">) => entry.id.startsWith("shell-");

export function ShellStep({ entry }: { entry: ToolEntry }) {
  const tx = useTx();
  const failed = entry.status === "failed";
  const working = entry.status === "pending" || entry.status === "running";
  const [open, setOpen] = useState<boolean | null>(null);
  const [all, setAll] = useState(false);
  const { command, lines, code } = shellOf(entry);
  const took = toolDuration(entry);
  // A failed one opens by itself; the person's press is what stands after.
  const shown = open ?? failed;
  const tail = all ? lines : lines.slice(-LAST_LINES);
  const before = lines.length - tail.length;
  return (
    <div className={styles.step} data-state={failed ? "failed" : working ? "working" : "done"} data-shell-step="">
      <button
        type="button"
        className={styles.row}
        aria-expanded={shown}
        onClick={() => setOpen(!shown)}
        title={tx("Your command, run in the game's folder")}
      >
        <span className={styles.state}>
          {working ? (
            <Spinner size={11} />
          ) : (
            <Icon name={failed ? "error" : "check"} size={12} label={failed ? tx("Failed") : tx("Done")} />
          )}
        </span>
        <code className={styles.command}>!{command}</code>
        <span className={styles.who} data-failed={failed || undefined}>
          {[tx("you"), code === null ? null : tx`exit ${code}`, took == null ? null : formatDuration(took)]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </button>
      {shown && (
        <div className={styles.well}>
          {lines.length === 0 ? (
            <p className={styles.quiet}>{tx("It wrote nothing.")}</p>
          ) : (
            <>
              {before > 0 && <p className={styles.quiet}>{tx`… ${before} lines before`}</p>}
              <pre className={styles.out}>{tail.join("\n")}</pre>
            </>
          )}
          {lines.length > LAST_LINES && (
            <button type="button" className={styles.all} onClick={() => setAll(!all)}>
              {all ? tx("Show the last lines") : tx`Show all ${lines.length} lines`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
