/**
 * The agents of a game the landing shows, from what the editor holds: an agent whose
 * conversation on the game waits on the person now (the agents' store, as the Agents view shows
 * it: its state, and the ask not yet answered), and what the game's window kept of them when the
 * game was left (platform/gameNotes.ts): whose the change on trial is, its files and their lines,
 * and the things their hands were on, named where they were drawn in the picture.
 */
import { useEffect } from "react";
import type { AgentEntry, AgentTask } from "@/bindings";
import { providerName } from "@/features/agents/session/shared";
import { loadEntries, useAgents } from "@/features/agents/store";
import { gameNotes, type GameNotes } from "@/platform/gameNotes";
import { useTx } from "@/platform/i18n";
import { useStart } from "./model";
import { useLandingAgents } from "./gameAgents";
import looks from "./StartLooks.module.css";

const slashes = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");

/** A conversation on the game in `folder`: begun there, or working in a folder inside it (its copy). */
export function onGame(task: Pick<AgentTask, "projectRoot" | "cwd">, folder: string): boolean {
  const game = slashes(folder);
  const at = (path: string | null | undefined) =>
    !!path && (slashes(path) === game || slashes(path).startsWith(`${game}/`));
  return at(task.projectRoot) || at(task.cwd);
}

/** What the newest ask not yet answered asks, in its own words: a question's, else the request's title. */
export function waitingAsk(entries: readonly AgentEntry[] | undefined): string | null {
  const open = (entries ?? []).filter((e) => (e.type === "permission" || e.type === "question") && e.chosen === null);
  const last = open.at(-1);
  if (!last || (last.type !== "permission" && last.type !== "question")) return null;
  const question = last.questions?.[0]?.question;
  return (question || last.title || "").trim() || null;
}

/** An agent's name as the editor knows it: the conversations' list, else the landing's own. */
export function useAgentName(): (id: string) => string {
  const listed = useStart((s) => s.agents);
  useAgents((s) => s.providers);
  return (id) => {
    const named = providerName(id);
    return named !== id ? named : (listed?.find((a) => a.id === id)?.name ?? id);
  };
}

/** An agent whose conversation on the game waits on the person now, and what it asks. */
export function useNeedsYou(folder: string): { who: string; asks: string | null } | null {
  const { tasks, entries } = useLandingAgents();
  // A conversation of the agents' store is read in it; one the host answered for comes with its entries.
  const own = useAgents((s) => s.tasks);
  const name = useAgentName();
  const waiting = [...tasks.values()].find((t) => t.status === "needsInput" && onGame(t, folder));
  // Its ask is in its conversation: read once, as the Agents view reads it.
  useEffect(() => {
    if (waiting && own.has(waiting.id) && !entries.has(waiting.id)) void loadEntries(waiting.id).catch(() => {});
  }, [waiting, entries, own]);
  if (!waiting) return null;
  return { who: name(waiting.provider), asks: waitingAsk(entries.get(waiting.id)) };
}

/** The notes the game's window kept of the game in `folder`. */
export function useGameNotes(folder: string): GameNotes | null {
  return gameNotes(folder);
}

/** "Claude · ball.luau +2 −1 · room1.toml": the change on trial as it was left. */
export function trialDetail(notes: GameNotes | null): string | null {
  if (!notes?.trial.length) return null;
  const files = notes.trial.map((f, i) =>
    i === 0 && f.added !== null && f.removed !== null ? `${f.path} +${f.added} −${f.removed}` : f.path,
  );
  return [notes.trialBy, ...files].filter(Boolean).join(" · ");
}

/** The agents' names on the things their hands were on, where the kept picture drew them. */
export function HoldLabels({ notes }: { notes: GameNotes | null }) {
  const tx = useTx();
  if (!notes?.holds.length) return null;
  return (
    <>
      {notes.holds.map((hold) => {
        // The game's window's words for the same tag.
        const { who } = hold;
        const name = hold.thing;
        return (
          <span
            key={`${hold.who}\n${hold.thing}`}
            className={looks.hold}
            data-tone={hold.tone}
            data-mark={hold.mark}
            data-testid="start-hold"
            style={{ left: `${hold.left}%`, top: `${hold.top}%` }}
            title={hold.mark === "now" ? tx`${who} is working on ${name}` : tx`${who} changed ${name}`}
          >
            {who} · {name}
          </span>
        );
      })}
    </>
  );
}
