/**
 * Hands on the stubbed game: who the engine says is in it (`session.hands`) and every change
 * each made (`session.writes`), in the shapes the pinned engine answers them, and one of the
 * editor's conversations at work. No agent runs: the conversation is put in the store.
 */
import type { Page } from "@playwright/test";

/** One change of a hand, as `session.writes` lists it. */
export interface HandWrite {
  hand: number;
  what: string;
  name: string;
  line: number | null;
  step: number;
  n: number;
}

/** A hand of `session.hands`, as the engine answers one. */
export interface StubHand {
  hand: number;
  who: string;
  kind: "person" | "agent";
  tag: string | null;
  connected?: boolean;
  last_write?: { entity: string; component: string; field: string; step: number } | null;
}

/**
 * The engine names these hands and these changes; `clock` is the last move of the run (who
 * moved it, to which step). A hand's `last_change` and `writes` are counted from `writes`.
 */
export async function stubHands(
  page: Page,
  hands: StubHand[],
  writes: HandWrite[] = [],
  clock: { hand: number; step: number; what: string; n: number } | null = null,
) {
  await page.evaluate(
    ({ hands, writes, clock }) => {
      const before = window.__ipc.handlers.engine_read!;
      window.__ipc.handlers.engine_read = (args) => {
        const asked = JSON.parse((args.params as string) || "{}") as { hand?: number; since?: number };
        if (args.method === "session.hands") {
          return JSON.stringify({
            step: window.__studio.step,
            clock,
            hands: hands.map((h) => {
              const mine = writes.filter((w) => w.hand === h.hand);
              const last = mine.at(-1);
              return {
                connected: h.connected ?? true,
                hand: h.hand,
                kind: h.kind,
                last_change: last
                  ? { line: last.line, mode: "free", n: last.n, name: last.name, step: last.step, what: last.what }
                  : null,
                last_run: null,
                last_write: h.last_write ?? null,
                mode: "free",
                model: null,
                since: 0,
                tag: h.tag,
                who: h.who,
                writes: mine.length,
              };
            }),
          });
        }
        if (args.method === "session.writes") {
          const listed = writes.filter(
            (w) => (asked.hand === undefined || w.hand === asked.hand) && w.n >= (asked.since ?? 0),
          );
          return JSON.stringify({
            kept: 4096,
            missed: null,
            next: (writes.at(-1)?.n ?? 0) + 1,
            step: window.__studio.step,
            writes: listed.map((w, i) => ({ at_ms: i * 31.5, mode: "free", ...w })),
          });
        }
        return before(args);
      };
    },
    { hands, writes, clock },
  );
}

/** One step of a conversation, as the agent layer keeps a tool call. */
export interface StubStep {
  title: string;
  status: "completed" | "running" | "failed";
  /** Files the step names, relative to the game's folder. */
  at?: string;
}

/**
 * Puts a conversation of Claude's in the store, in front: what was asked, its steps, its
 * state. Returns the moment it was sent, on the page's clock.
 */
export async function stubConversation(
  page: Page,
  talk: {
    id: string;
    asked: string;
    status: string;
    steps: StubStep[];
    agoMs?: number;
    /** What the person said while it worked, waiting its turn (the task's queue, as the host keeps it). */
    queued?: string[];
    /** A sub-agent's conversation: the task its parent gave it first, its report to the parent last. */
    fromParent?: { task: string; report: string };
  },
): Promise<number> {
  return page.evaluate(async (talk) => {
    const path = "/src/features/agents/store.ts";
    const projectPath = "/src/platform/project.ts";
    const store = await import(/* @vite-ignore */ path);
    const { useProject } = await import(/* @vite-ignore */ projectPath);
    const root: string = useProject.getState().project.root;
    const now = Date.now();
    const sent = now - (talk.agoMs ?? 64_000);
    const task = {
      projectRoot: null,
      id: talk.id,
      title: talk.asked,
      provider: "claude",
      model: null,
      status: talk.status,
      isolation: "local",
      cwd: root,
      branch: null,
      base: null,
      baseCommit: null,
      error: null,
      createdMs: sent,
      updatedMs: now,
      config: [],
      commands: [],
      usage: null,
      queue: (talk.queued ?? []).map((text, i) => ({ id: `q${i + 1}`, prompt: { text, files: [], images: [] } })),
      capabilities: {},
      resetsMs: null,
      retry: null,
      background: [],
    };
    const entries: unknown[] = [
      { type: "user", text: talk.asked, attachments: [], sentMs: sent, doneMs: talk.status === "running" ? null : now },
      ...talk.steps.map((s) => ({
        type: "tool",
        id: s.title,
        title: s.title,
        kind: "edit",
        status: s.status,
        locations: s.at ? [`${root}/${s.at}`] : [],
        output: null,
        diffs: [],
      })),
    ];
    if (talk.fromParent) {
      entries.splice(1, 0, { type: "message", incoming: true, text: talk.fromParent.task });
      entries.push({ type: "message", incoming: false, text: talk.fromParent.report });
    }
    window.__ipc.handlers.agent_subscribe = () => ({ task, entries });
    const claude = {
      id: "claude",
      name: "Claude",
      command: "claude",
      program: "claude",
      args: [],
      defaultProgram: null,
      defaultArgs: [],
      loginHint: null,
      commandOverridden: false,
      commandEditable: true,
      commandReadOnlyReason: null,
      installed: true,
      env: {},
      commands: [],
      source: { kind: "custom" },
      config: [],
    };
    window.__ipc.handlers.agent_providers = () => [claude];
    store.useAgents.setState({
      providers: [claude],
      tasks: new Map([[talk.id, task]]),
      entries: new Map([[talk.id, entries]]),
      docked: talk.id,
      homeOpen: false,
    });
    return sent;
  }, talk);
}
