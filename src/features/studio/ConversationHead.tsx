/**
 * The conversation's head where a game carries it, as the frame draws it: the agents at work
 * on the game by name (the open one pressed, one that waits for the person says so), the open
 * conversation's state at the right ("Working · 0:42", "Done"), and a button with everyone on
 * the game: a new conversation, the earlier ones, all of them. Read from the agents' store as
 * it is; nothing of it is changed here.
 */
import { useRef, useState } from "react";
import clsx from "clsx";
import type { AgentEntry, AgentStatus, AgentTask } from "@/bindings";
import { providerName, useNow } from "@/features/agents/session/shared";
import { openHome, openTask, useAgents } from "@/features/agents/store";
import { executeAction } from "@/platform/actions";
import { useEngineSettings } from "@/platform/engineSettings";
import { useTx } from "@/platform/i18n";
import { Menu, type MenuItem } from "@/ui";
import { toolWindowService } from "@/workbench/contributions";
import { conversationNames, taskRunsOn } from "./agentWho";
import { openAsks } from "./asks";
import { useStudioLayout } from "./layout";
import { SCENE_WINDOW } from "./model";
import { useNarrow } from "./narrow";
import { useStudio } from "./store";
import { useThingRows } from "./ThingsList";
import { showParty, useParty } from "./party";
import { FocusCard } from "./FocusCard";
import styles from "./Column.module.css";

/** Besides the open one, at most this many conversations at work have a name in the head. */
const OTHERS = 2;
/** The earlier conversations everyone's menu lists, newest first; the rest are in all of them. */
const EARLIER = 8;

const atWork = (status: AgentStatus) => status === "starting" || status === "running" || status === "needsInput";

/** 0:42, 12:05, 1:02:09: how long the agent has worked on the request. */
export function clockOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** The last of the person's requests in the conversation. */
const lastRequest = (entries: readonly AgentEntry[]) => entries.findLast((e) => e.type === "user");

/** When the request the agent works on was sent: the last of the person's in the conversation. */
function useSentAt(task: string): number | null {
  return useAgents((s) => {
    const e = lastRequest(s.entries.get(task) ?? []);
    return e?.type === "user" ? (e.sentMs ?? null) : null;
  });
}

/** How long the last request's turn took, once it ended: from its sending to its end, in ms. */
function useTurnTook(task: string): number | null {
  return useAgents((s) => {
    const e = lastRequest(s.entries.get(task) ?? []);
    return e?.type === "user" && e.sentMs != null && e.doneMs != null ? e.doneMs - e.sentMs : null;
  });
}

/** A conversation started in its own copy of the game: it works in the copy's folder (ide-host own_copy.rs). */
const inOwnCopy = (task: AgentTask) => /[\\/]\.frost[\\/]copies[\\/][^\\/]+$/.test(task.cwd);

/** The open conversation, if one is open (not the page a new one starts from). */
function useOpen(): AgentTask | undefined {
  return useAgents((s) => (!s.homeOpen && s.docked ? s.tasks.get(s.docked) : undefined));
}

/** At the left of the head: the agents on the game by name, the open one pressed. */
export function ConversationHead() {
  const tx = useTx();
  // An agent the editor does not know by name yet is "Agent", as in the composer's row.
  const named = (id: string) => {
    const name = providerName(id);
    return name === id ? tx("Agent") : name;
  };
  const tasks = useAgents((s) => s.tasks);
  const draft = useAgents((s) => s.draft.provider);
  const names = conversationNames(tasks.values(), useEngineSettings().agentName);
  // A conversation by the name it goes by, and always beside it what runs underneath (agentWho.ts).
  const who = (t: AgentTask) => (
    <>
      {names.get(t.id)}
      <span className={styles.tabPicked}> · {taskRunsOn(t)}</span>
    </>
  );
  // Names are read from the agents the editor knows; they arrive after the window opens.
  useAgents((s) => s.providers);
  const open = useOpen();
  const others = [...tasks.values()].filter((t) => t.id !== open?.id && atWork(t.status)).slice(-OTHERS);
  // Under 1040 the inspector and the conversation share the pane: its tab is first in the head.
  const shared = useNarrow((n) => n.shared);
  const inspector = useNarrow((n) => n.shared && n.tab === "inspector");
  const talk = () => shared && void executeAction("studio.shared.conversation");
  return (
    <div className={styles.agents} role="group" aria-label={tx("Agents on this game")}>
      {shared && <InspectorTab pressed={inspector} />}
      <button
        type="button"
        className={styles.agent}
        aria-pressed={!inspector}
        title={open?.title || undefined}
        onClick={() => {
          talk();
          if (open) openTask(open.id);
        }}
      >
        {open ? who(open) : named(draft)}
        {open && inOwnCopy(open) && <span className={styles.tabPicked}> · {tx("its own copy")}</span>}
      </button>
      {others.map((t) => (
        <button
          key={t.id}
          type="button"
          className={styles.agent}
          aria-pressed="false"
          title={t.title || undefined}
          onClick={() => {
            talk();
            openTask(t.id);
          }}
        >
          {who(t)}
          {t.status === "needsInput" && (
            <>
              {" · "}
              <em className={styles.needsYou}>{tx("needs you")}</em>
            </>
          )}
        </button>
      ))}
    </div>
  );
}

/** What the inspector's head calls the picked thing: its own name in a group, its label alone. */
function pickedName(
  rows: ReturnType<typeof useThingRows>,
  entities: readonly { id: string; name: string | null }[],
  id: string,
): string {
  for (const row of rows) {
    if (row.kind === "thing" && row.id === id) return row.label;
    const member = row.kind === "group" ? row.members.find((m) => m.id === id) : undefined;
    if (row.kind === "group" && member)
      return entities.find((e) => e.id === id)?.name ?? `${row.label} ${member.label}`;
  }
  return entities.find((e) => e.id === id)?.name ?? id;
}

/**
 * The shared pane's tab for the inspector. While the conversation shows, a pick does not switch
 * the pane: the tab names what is picked instead, quietly.
 */
function InspectorTab({ pressed }: { pressed: boolean }) {
  const tx = useTx();
  const selection = useStudio((s) => s.selection);
  const entities = useStudio((s) => s.entities);
  const rows = useThingRows();
  const name = !pressed && selection ? pickedName(rows, entities, selection) : null;
  return (
    <button
      type="button"
      className={styles.agent}
      aria-pressed={pressed}
      onClick={() => void executeAction("studio.shared.inspector")}
    >
      {tx("Inspector")}
      {name && <span className={styles.tabPicked}> · {name}</span>}
    </button>
  );
}

/**
 * At the right end of the head: the open conversation's state, and everyone working on the
 * game (the conversation alone is the title bar's switch).
 */
export function ConversationEnd() {
  const tx = useTx();
  const open = useOpen();
  const tasks = useAgents((s) => s.tasks);
  const [menuOpen, setMenuOpen] = useState(false);
  const game = useStudioLayout((s) => s.layout === "studio");
  const alone = useStudioLayout((s) => s.layout === "focus");
  const party = useParty((s) => s.tab === "party");
  const earlier = [...tasks.values()]
    .filter((t) => t.status !== "archived")
    .slice(-EARLIER)
    .reverse();
  const items: MenuItem[] = [
    { label: tx("New conversation"), run: () => openHome() },
    ...(earlier.length ? [{ kind: "separator" } as MenuItem] : []),
    ...earlier.map((t): MenuItem => ({
      label: t.title || t.id,
      checked: t.id === open?.id,
      run: () => openTask(t.id),
    })),
    { kind: "separator" },
    { kind: "action", action: "agents.sessions", label: tx("All conversations…"), icon: "" },
  ];
  const people = useRef<HTMLButtonElement>(null);
  return (
    <div className={styles.end}>
      {/* The conversation alone: the game is a small live card at the window's top right. */}
      {alone && <FocusCard />}
      {open && <State task={open} />}
      <button
        ref={people}
        type="button"
        className={styles.switch}
        aria-label={tx("Everyone working on this game")}
        title={tx("Everyone working on this game")}
        aria-haspopup={game ? undefined : "menu"}
        aria-expanded={game ? party : menuOpen}
        onClick={() => {
          // Beside the game it is Party, in the left column (frame 6's one Party door); among
          // the files, the conversations' menu.
          if (!game) return setMenuOpen((v) => !v);
          toolWindowService().show(SCENE_WINDOW);
          if (party) useParty.setState({ tab: "inspector", picked: null });
          else showParty();
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" className={styles.small}>
          <path d="M6 7.2a2.2 2.2 0 1 0 0-4.4a2.2 2.2 0 0 0 0 4.4zM2 13c0-2.2 1.8-3.8 4-3.8s4 1.6 4 3.8M10.5 7a2 2 0 1 0-.6-3.9M11 9.3c1.8.2 3 1.6 3 3.5" />
        </svg>
      </button>
      <Menu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={people}
        items={items}
        placement="bottom-end"
        aria-label={tx("Everyone working on this game")}
      />
    </div>
  );
}

/** The open conversation's state, in the colour of that state: at work, waiting for you, done. */
function State({ task }: { task: AgentTask }) {
  const tx = useTx();
  const working = task.status === "running" || task.status === "starting";
  const now = useNow(working ? 1000 : 60_000);
  const since = useSentAt(task.id);
  const elapsed = since === null ? null : clockOf(now - since);
  const tookMs = useTurnTook(task.id);
  const took = tookMs === null ? null : clockOf(tookMs);
  // How many asks wait, when more than one does: "Needs you · 2".
  const asks = useAgents((s) => openAsks(s.entries.get(task.id)));
  const words: Partial<Record<AgentStatus, string>> = {
    starting: tx("Starting"),
    running: elapsed === null ? tx("Working") : tx`Working · ${elapsed}`,
    needsInput: asks > 1 ? tx`Needs you · ${asks}` : tx("Needs you"),
    ready: took === null ? tx("Done") : tx`Done · ${took}`,
    failed: tx("Stopped"),
    limited: tx("At its limit"),
  };
  const said = words[task.status];
  if (!said) return null;
  return (
    <span
      className={clsx(
        styles.state,
        working && styles.stateWorking,
        task.status === "needsInput" && styles.stateNeedsYou,
      )}
      role="status"
    >
      {said}
    </span>
  );
}
