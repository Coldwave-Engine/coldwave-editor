import { textOf, typeIn } from "./composerTesting";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AgentEntry, AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import {
  agentConversationId,
  registerAgentConversationProvider,
  type AgentConversationSnapshot,
  type AgentConversationTarget,
} from "@/workbench/agentConversations";
import { registerAgentSessionAccessProvider, type AgentSessionAccessState } from "@/workbench/agentSessionAccess";
import {
  registerAgentContextProvider,
  registerAgentExecutionRoute,
  type AgentContextReference,
  useAgentContext,
} from "@/workbench/agentContext";
import { SessionEditor } from "./SessionEditor";
import styles from "./Session.module.css";
import { registerConversationReviewFlush } from "./conversationReviewDrafts";
import { SESSION_KIND, sessionKey } from "./model";
import { readComposerDrafts, writeComposerDrafts } from "./composerPersistence";
import {
  composerDraft,
  disconnect,
  respond,
  reviewConversation,
  sendMessage,
  updateComposer,
  useAgents,
} from "./store";

const backend = vi.hoisted(() => ({
  prompt: vi.fn(),
  respond: vi.fn(),
  entries: vi.fn(),
  changes: vi.fn(),
  probe: vi.fn(),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  commands: {
    agentPrompt: backend.prompt,
    agentRespond: backend.respond,
    agentEntries: backend.entries,
    agentChanges: backend.changes,
    fsProbe: backend.probe,
  },
}));
const disposers: Array<() => void> = [];
beforeEach(() => {
  vi.clearAllMocks();
  disconnect();
  useRemote.setState({ session: null });
  useProject.setState({
    project: { root: "/project", name: "Project", isGit: false, trusted: true } as never,
    settings: null,
  });
  useAgents.setState({ loaded: true, providers: [], sessionLocation: "editor" });
});
afterEach(() => {
  disposers
    .splice(0)
    .reverse()
    .forEach((dispose) => dispose());
  disconnect();
});
function setup(kind: AgentConversationTarget["kind"] = "task") {
  const target: AgentConversationTarget = {
    providerId: "test.crew",
    kind,
    id: kind === "member" ? "hal" : "remote-task",
    root: "/project",
    origin: "https://crew.example",
    account: "alice",
  };
  const id = agentConversationId(target);
  let access: AgentSessionAccessState = { status: "allowed", identity: "alice:/project" };
  const listeners = new Set<() => void>();
  disposers.push(
    registerAgentSessionAccessProvider({
      id: "test-access",
      matches: (provider) => provider === "coldwave-crew",
      getSnapshot: () => access,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      refresh: async () => access,
    }),
  );
  const task: AgentTask = {
    id,
    title: "Crew task",
    provider: "coldwave-crew",
    status: "ready",
    isolation: "local",
    projectRoot: "/project",
    model: null,
    cwd: "/project",
    branch: null,
    base: null,
    baseCommit: null,
    error: null,
    createdMs: 0,
    updatedMs: 0,
    config: [],
    commands: [],
    usage: null,
    queue: [],
  };
  let publish!: (snapshot: AgentConversationSnapshot) => void;
  let signal!: AbortSignal;
  const session = {
    send: vi.fn(async (_text: string) => {}),
    respond: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    review: vi.fn(async () => {}),
    loadEarlier: vi.fn(async () => {}),
    close: vi.fn(),
  };
  const open = vi.fn(async (_target, _id, next, currentSignal) => {
    publish = next;
    signal = currentSignal;
    next({ task, entries: [{ type: "agent", text: "Initial Crew reply" }], canSend: true, statusText: "Live" });
    return session;
  });
  const start = vi.fn();
  disposers.push(
    registerAgentConversationProvider({ id: "test.crew", label: "Crew", agentProviderId: "coldwave-crew", open }),
    registerAgentExecutionRoute({
      id: "test.crew.route",
      label: kind === "task" ? "Cloud Crew" : "Local Crew",
      providerId: "coldwave-crew",
      conversation: { providerId: target.providerId, kind },
      matchesConversationRecipient: (reference, conversation) =>
        reference.providerId === "test.context" &&
        reference.root === conversation.root &&
        reference.id === [conversation.account, conversation.id].join(":"),
      start,
    }),
  );
  const view = render(
    <SessionEditor input={{ kind: SESSION_KIND, key: sessionKey(id), data: { task: id, conversation: target } }} />,
  );
  disposers.push(view.unmount);
  return {
    id,
    view,
    session,
    open,
    start,
    get signal() {
      return signal;
    },
    get publish() {
      return publish;
    },
    emit(entries: AgentEntry[], canSend = true, extra: Partial<AgentConversationSnapshot> = {}) {
      publish({ task, entries, canSend, statusText: "Live", ...extra });
    },
    setAccess(next: AgentSessionAccessState) {
      access = next;
      listeners.forEach((listener) => listener());
    },
  };
}
it.each(["ready", "failed", "limited", "needsInput"] as const)(
  "marks a background plugin conversation unread on transition to %s",
  async (status) => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      const app = setup();
      await screen.findByText("Initial Crew reply");
      const task = useAgents.getState().tasks.get(app.id)!;
      expect(useAgents.getState().unread.has(app.id)).toBe(false);
      act(() => app.emit([], false, { task: { ...task, status: "running" } }));
      expect(useAgents.getState().unread.has(app.id)).toBe(false);
      act(() => app.emit([], true, { task: { ...task, status } }));
      expect(useAgents.getState().unread.has(app.id)).toBe(true);
    } finally {
      focus.mockRestore();
    }
  },
);

it("streams Crew replies, tools and results into the same native session and composer without a reload", async () => {
  const app = setup();
  expect(await screen.findByText("Initial Crew reply")).toBeInTheDocument();
  expect(screen.getByText("Crew")).toBeInTheDocument();
  expect(screen.queryByText("coldwave-crew")).toBeNull();
  const composer = screen.getByRole("textbox", { name: "Message" });
  await act(async () =>
    app.emit([
      { type: "agent", text: "A live Crew reply" },
      {
        type: "tool",
        id: "tool-one",
        title: "Run checks",
        kind: "execute",
        status: "completed",
        locations: [],
        output: "All checks passed",
        diffs: [],
      },
      { type: "agent", text: "Final Crew result" },
    ]),
  );
  expect(await screen.findByText("A live Crew reply")).toBeInTheDocument();
  expect(screen.getByText("Final Crew result")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Message" })).toBe(composer);
  expect(app.open).toHaveBeenCalledTimes(1);
  expect(backend.entries).not.toHaveBeenCalled();
  expect(backend.changes).not.toHaveBeenCalled();
});
it("keeps Crew destination controls between a pending approval and the reply composer", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  await act(async () =>
    app.emit([
      {
        type: "permission",
        id: 42,
        title: "Review the proposed action",
        options: [{ id: "allow", name: "Approve action", kind: "allow_once" }],
        chosen: null,
      },
    ]),
  );
  const approval = screen.getByRole("button", { name: "Approve action" });
  const route = screen.getByRole("button", { name: "Execution route" });
  const composer = screen.getByRole("textbox", { name: "Message" });
  expect(route).toHaveTextContent("Cloud Crew");
  expect(approval.compareDocumentPosition(route) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(route.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(route.closest("[data-agent-composer]")).toBe(composer.closest("[data-agent-composer]"));
  expect(app.session.respond).not.toHaveBeenCalled();
});
it("hydrates a persisted plugin draft during failed restore and retains edits through retry", async () => {
  const root = "/restore-project";
  useProject.setState({ project: { root, name: "Restore", isGit: false, trusted: true, settings: {} } });
  useAgents.setState({ composers: new Map() });
  const target: AgentConversationTarget = { providerId: "test.restore", kind: "task", id: "saved", root };
  const id = agentConversationId(target);
  const scope = JSON.stringify(["local", root]);
  writeComposerDrafts(
    scope,
    new Map([
      [
        id,
        {
          text: "Keep my unsent draft",
          files: [],
          images: [],
          references: [],
          requestId: "saved-request",
        },
      ],
    ]),
  );
  const task: AgentTask = {
    id,
    provider: "test.restore",
    title: "Restored chat",
    status: "ready",
    isolation: "local",
    cwd: root,
    projectRoot: root,
    model: null,
    branch: null,
    base: null,
    baseCommit: null,
    error: null,
    createdMs: null,
    updatedMs: null,
    config: [],
    commands: [],
    usage: null,
    queue: [],
  };
  const send = vi.fn(async () => {});
  const open = vi.fn(async (_target, _id, publish) => {
    if (open.mock.calls.length === 1) throw new Error("Provider timed out");
    publish({ task, entries: [{ type: "agent", text: "Restored history" }], canSend: true });
    return { send, respond: vi.fn(async () => {}), reload: vi.fn(async () => {}), close: vi.fn() };
  });
  disposers.push(registerAgentConversationProvider({ id: target.providerId, agentProviderId: task.provider, open }));
  const view = render(
    <SessionEditor input={{ kind: SESSION_KIND, key: sessionKey(id), data: { task: id, conversation: target } }} />,
  );
  disposers.push(view.unmount);
  await screen.findByText("Provider timed out", { exact: false });
  const box = screen.getByRole("textbox", { name: "Message" });
  expect(textOf(box)).toBe("Keep my unsent draft");
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  typeIn(box, "Keep my edited draft");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send).not.toHaveBeenCalled();
  expect(readComposerDrafts(scope).get(id)?.text).toBe("Keep my edited draft");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("Restored history");
  expect(textOf(screen.getByRole("textbox", { name: "Message" }))).toBe("Keep my edited draft");
  expect(send).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(2);
});
it("uses the shared text-only composer without rendering an empty menu count", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const send = screen.getByRole("button", { name: "Send" });
  expect(send.parentElement?.textContent).toBe("");
  expect(screen.queryByRole("button", { name: "Add Context" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Model" })).not.toBeInTheDocument();
  const composer = screen.getByRole("textbox", { name: "Message" });
  typeIn(composer, "Use the existing chat");
  fireEvent.click(send);
  await waitFor(() => expect(app.session.send).toHaveBeenCalledWith("Use the existing chat"));
  expect(backend.prompt).not.toHaveBeenCalled();
});
it.each([false, true])(
  "consumes only the acknowledged conversation draft while running (edited=%s)",
  async (edited) => {
    const app = setup("member");
    await screen.findByText("Initial Crew reply");
    let acknowledge!: () => void;
    app.session.send.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          acknowledge = resolve;
        }),
    );
    const composer = screen.getByRole("textbox", { name: "Message" });
    typeIn(composer, "Introduce yourself");
    const submitted = composerDraft(app.id);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(app.session.send).toHaveBeenCalledWith("Introduce yourself"));
    act(() => {
      app.emit([{ type: "user", text: "Introduce yourself", attachments: [] }], true, {
        task: { ...useAgents.getState().tasks.get(app.id)!, status: "running" },
        statusText: "Writing",
      });
      updateComposer(app.id, { contextPending: false });
    });
    expect(composerDraft(app.id)).not.toBe(submitted);
    expect(composerDraft(app.id).requestId).toBe(submitted.requestId);
    if (edited) typeIn(composer, "A follow-up I have not sent");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await act(async () => acknowledge());
    await waitFor(() => expect(textOf(composer)).toBe(edited ? "A follow-up I have not sent" : ""));
    if (edited) expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(composerDraft(app.id).text).toBe(edited ? "A follow-up I have not sent" : "");
    expect(app.session.send).toHaveBeenCalledTimes(1);
    expect(useAgents.getState().tasks.get(app.id)?.status).toBe("running");
    expect(backend.prompt).not.toHaveBeenCalled();
  },
);
it("shows the provider once by the composer while retaining meaningful conversation status", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  act(() => app.emit([], true, { statusText: "Crew" }));
  expect(screen.getByRole("button", { name: "Execution route" })).toHaveTextContent("Cloud Crew");
  const status = app.view.container.querySelector(`.${styles.statusBar}`)!;
  expect(status).not.toHaveTextContent("Crew");
  act(() => app.emit([], true, { statusText: "Draft ready for review" }));
  expect(status).toHaveTextContent("Draft ready for review");
});
it("folds completed commentary while preserving every durable result and tool details", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const composer = screen.getByRole("textbox", { name: "Message" });
  await act(async () =>
    app.emit(
      [
        { type: "user", text: "Investigate the result", attachments: [], steered: false },
        { type: "agent", text: "Inspecting the repository" },
        {
          type: "tool",
          id: "read-one",
          title: "Read collector.ts",
          kind: "read",
          status: "completed",
          locations: [],
          output: "Collector source",
          diffs: [],
        },
        { type: "agent", text: "Intermediate commentary" },
        { type: "agent", text: "The first result remains visible" },
        { type: "agent", text: "Saving the result" },
        { type: "agent", text: "The final result remains visible" },
        { type: "agent", text: "Shift completed" },
      ],
      true,
      {
        entryPresentation: {
          1: "activity",
          2: "activity",
          3: "response",
          4: "result",
          5: "activity",
          6: "result",
          7: "activity",
        },
      },
    ),
  );
  for (const text of ["The first result remains visible", "The final result remains visible"]) {
    expect(screen.getByText(text).closest("details")).toBeNull();
  }
  for (const text of ["Intermediate commentary", "Inspecting the repository", "Saving the result", "Shift completed"]) {
    expect(screen.queryByText(text)).toBeNull();
  }
  const turn = screen.getByText("Read 1 file · 1 message · 1 update").closest("details")!;
  expect(turn.open).toBe(false);
  turn.open = true;
  fireEvent(turn, new Event("toggle"));
  expect(screen.getByText("Intermediate commentary")).toBeInTheDocument();
  expect(within(turn).queryByText("Read 1 file · 1 update")).toBeNull();
  expect(screen.getByText("Inspecting the repository")).toBeInTheDocument();
  expect(screen.getByText("Read collector.ts")).toBeInTheDocument();
  expect(screen.queryByText("Collector source")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Message" })).toBe(composer);
  expect(app.open).toHaveBeenCalledTimes(1);
});
it("keeps shared wake boundaries and earlier replies visible outside the preceding user turn", async () => {
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  const composer = screen.getByRole("textbox", { name: "Message" });
  typeIn(composer, "Unsent follow-up");
  const entries: AgentEntry[] = [
    { type: "user", text: "Try again", attachments: [], sentMs: 1000 },
    { type: "agent", text: "Earlier direct reply; no action was sent." },
    { type: "agent", text: "Health patrol due; complete wake context" },
    { type: "agent", text: "Scheduled patrol report; no action was sent." },
    { type: "agent", text: "Paused by supervisor" },
    { type: "agent", text: "Shared inbox context" },
    { type: "agent", text: "A separate shared activity reply" },
  ];
  const metadata = {
    entryPresentation: {
      2: "boundary",
      4: "boundary",
      5: "boundary",
    } as AgentConversationSnapshot["entryPresentation"],
    entryLabels: { 2: "Scheduled wake · 1 item", 4: "Paused", 5: "Member woke up · 2 items" },
    entryTimestamps: { 2: "2026-11-13T12:30:00Z" },
  };
  await act(async () => app.emit(entries, true, metadata));
  for (const text of [
    "Earlier direct reply; no action was sent.",
    "Scheduled patrol report; no action was sent.",
    "A separate shared activity reply",
  ])
    expect(screen.getByText(text).closest("details")).toBeNull();
  const wake = screen.getByText("Scheduled wake · 1 item").closest("details")!;
  expect(wake.parentElement?.closest("details")).toBeNull();
  expect(wake.querySelector("time")).toHaveAttribute("datetime", "2026-11-13T12:30:00Z");
  expect(wake.closest("[data-message]")).toBeNull();
  expect(screen.getByText("Paused")).toBeInTheDocument();
  expect(screen.getByText("Member woke up · 2 items")).toBeInTheDocument();
  wake.open = true;
  expect(within(wake).getByText("Health patrol due; complete wake context")).toBeInTheDocument();
  await act(async () => app.emit([...entries, { type: "agent", text: "Further shared update" }], true, metadata));
  expect(screen.getByText("Scheduled wake · 1 item").closest("details")).toBe(wake);
  expect(wake.open).toBe(true);
  await act(async () =>
    app.emit(
      [
        { type: "user", text: "An earlier shift request", attachments: [] },
        { type: "agent", text: "An earlier shift reply" },
        ...entries,
        { type: "agent", text: "Further shared update" },
      ],
      true,
      {
        entryPresentation: { 4: "boundary", 6: "boundary", 7: "boundary" },
        entryLabels: { 4: "Scheduled wake · 1 item", 6: "Paused", 7: "Member woke up · 2 items" },
        entryTimestamps: { 4: "2026-11-13T12:30:00Z" },
      },
    ),
  );
  expect(screen.getByText("Scheduled wake · 1 item").closest("details")).toBe(wake);
  expect(wake.open).toBe(true);
  expect(screen.getByRole("textbox", { name: "Message" })).toBe(composer);
  expect(textOf(composer)).toBe("Unsent follow-up");
  expect(app.session.send).not.toHaveBeenCalled();
  expect(app.open).toHaveBeenCalledTimes(1);
});

it("bounds the first member tail at the nearest wake while a reader holds the transcript", async () => {
  useAgents.setState({ scrollPositions: new Map() });
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  const scroller = app.view.container.querySelector<HTMLElement>(`.${styles.stream}`)!;
  fireEvent.pointerDown(scroller);
  const entries: AgentEntry[] = [
    { type: "user", text: "Old shared request", attachments: [] },
    ...Array.from({ length: 60 }, (_, index): AgentEntry => ({ type: "agent", text: `Old reply ${index}` })),
    { type: "agent", text: "Recent wake context" },
    ...Array.from({ length: 45 }, (_, index): AgentEntry => ({ type: "agent", text: `Recent reply ${index}` })),
  ];
  await act(async () =>
    app.emit(entries, true, {
      entryPresentation: { 61: "boundary" },
      entryLabels: { 61: "Scheduled wake" },
    }),
  );
  expect(screen.getByText("Scheduled wake")).toBeInTheDocument();
  expect(screen.getByText("Recent reply 0")).toBeInTheDocument();
  expect(screen.getByText("Recent reply 44")).toBeInTheDocument();
  expect(screen.queryByText("Old shared request")).toBeNull();
  expect(screen.queryByText("Old reply 59")).toBeNull();
});

it("names completed remote edit work even when it has no local file locations", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  await act(async () =>
    app.emit(
      [
        { type: "user", text: "Update the remote module", attachments: [], steered: false },
        {
          type: "tool",
          id: "edit-one",
          title: "Edit remote collector",
          kind: "edit",
          status: "completed",
          locations: [],
          output: null,
          diffs: [],
        },
        { type: "agent", text: "Remote result remains visible" },
      ],
      true,
      { entryPresentation: { 1: "activity", 2: "result" } },
    ),
  );
  const fold = screen.getByText("1 tool call").closest("details")!;
  expect(fold.open).toBe(false);
  expect(screen.getByText("Remote result remains visible").closest("details")).toBeNull();
  fold.open = true;
  fireEvent(fold, new Event("toggle"));
  expect(within(fold).getByText("Edit remote collector")).toBeInTheDocument();
});
it.each([false, true])(
  "anchors prepended history without reopening folds or following old user messages (live tail: %s)",
  async (growing) => {
    const app = setup();
    await screen.findByText("Initial Crew reply");
    const entries: AgentEntry[] = [
      { type: "user", text: "Current question", attachments: [], steered: false },
      { type: "agent", text: "Complete operational details retained inside the disclosure." },
      { type: "agent", text: "Current result" },
      { type: "user", text: "Later question", attachments: [], steered: false },
      { type: "agent", text: "Later result" },
    ];
    await act(async () =>
      app.emit(entries, true, {
        entryPresentation: { 1: "activity", 2: "result", 4: "result" },
        entryLabels: { 1: "Agent resumed" },
      }),
    );
    const fold = screen.getByText("Activity · 1 update").closest("details")!;
    fold.open = true;
    fireEvent(fold, new Event("toggle"));
    const detail = screen.getByText("Agent resumed").closest("details")!;
    detail.open = true;
    const scroller = app.view.container.querySelector<HTMLElement>(`.${styles.stream}`)!;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 2000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 400 });
    scroller.scrollTop = 200;
    fireEvent.wheel(scroller, { deltaY: -100 });
    fireEvent.scroll(scroller);
    const first = scroller.firstElementChild!;
    vi.spyOn(first, "getBoundingClientRect")
      .mockReturnValueOnce({ top: 100 } as DOMRect)
      .mockReturnValue({ top: 500 } as DOMRect);
    const older: AgentEntry[] = [
      { type: "user", text: "Earlier question", attachments: [], steered: false },
      { type: "agent", text: "Earlier result" },
    ];
    const current = entries.map((entry) => ({ ...entry }));
    if (growing) current[4] = { type: "agent", text: "Later result, still streaming" };
    await act(async () =>
      app.emit([...older, ...current, ...(growing ? [{ type: "agent" as const, text: "Live update" }] : [])], true, {
        entryPresentation: { 1: "result", 3: "activity", 4: "result", 6: "result" },
        entryLabels: { 3: "Agent resumed" },
      }),
    );
    expect(screen.getByText("Earlier question")).toBeInTheDocument();
    expect(screen.getByText("Activity · 1 update").closest("details")).toBe(fold);
    expect(fold.open).toBe(true);
    expect(screen.getByText("Agent resumed").closest("details")).toBe(detail);
    expect(detail.open).toBe(true);
    expect(first.isConnected).toBe(true);
    expect(scroller.scrollTop).toBe(600);
    expect(useAgents.getState().scrollPositions.get(app.id)).toEqual({ top: 600, stick: false });
    expect(screen.getByRole("button", { name: "Jump to Latest" })).toBeInTheDocument();
    expect(app.open).toHaveBeenCalledTimes(1);
  },
);
it("includes a long completed turn's user boundary before folding its painted tail", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const entries: AgentEntry[] = [
    { type: "user", text: "The original question", attachments: [], steered: false },
    ...Array.from({ length: 60 }, (_, index): AgentEntry => ({ type: "agent", text: `Interim reply ${index}` })),
    { type: "agent", text: "Durable result after a long turn" },
    { type: "agent", text: "Shift completed" },
  ];
  await act(async () => app.emit(entries, true, { entryPresentation: { 61: "result", 62: "activity" } }));
  expect(screen.getByText("The original question")).toBeInTheDocument();
  expect(screen.getByText("Durable result after a long turn").closest("details")).toBeNull();
  expect(screen.queryByText("Interim reply 59")).toBeNull();
  expect(screen.getByText("60 messages").closest("details")?.open).toBe(false);
});
it("respects individual tool rows when a conversation supplies presentation metadata", async () => {
  useProject.setState({ settings: { agents: { foldTurns: false, toolCalls: "individual" } } as never });
  const app = setup();
  await screen.findByText("Initial Crew reply");
  await act(async () =>
    app.emit(
      [
        {
          type: "tool",
          id: "read-one",
          title: "Read collector.ts",
          kind: "read",
          status: "completed",
          locations: [],
          output: "Collector source",
          diffs: [],
        },
        {
          type: "tool",
          id: "read-two",
          title: "Read config.ts",
          kind: "read",
          status: "completed",
          locations: [],
          output: null,
          diffs: [],
        },
        { type: "agent", text: "Final response" },
      ],
      true,
      { entryPresentation: { 0: "activity", 1: "activity", 2: "response" } },
    ),
  );
  expect(screen.getByText("Read collector.ts")).toBeInTheDocument();
  expect(screen.getByText("Read config.ts")).toBeInTheDocument();
  expect(screen.queryByText("Read 2 files")).toBeNull();
});
it("sends native composer text and answers native question cards through the conversation adapter", async () => {
  const app = setup();
  const composer = await screen.findByRole("textbox", { name: "Message" });
  typeIn(composer, "Please continue");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(app.session.send).toHaveBeenCalledWith("Please continue"));
  expect(textOf(composer)).toBe("");
  await act(async () =>
    app.emit([
      {
        type: "permission",
        id: 17,
        title: "Crew question",
        chosen: null,
        options: [],
        questions: [
          { answerKey: "q-one", question: "Which option?", options: [{ label: "Continue" }, { label: "Stop" }] },
        ],
      },
    ]),
  );
  const question = screen.getByRole("form", { name: "Crew question" });
  fireEvent.click(within(question).getByRole("radio", { name: /Continue/ }));
  fireEvent.click(within(question).getByRole("button", { name: "Submit" }));
  await waitFor(() => expect(app.session.respond).toHaveBeenCalledWith(17, JSON.stringify({ "q-one": ["Continue"] })));
  expect(backend.prompt).not.toHaveBeenCalled();
  expect(backend.respond).not.toHaveBeenCalled();
});
function contextReference(kind: AgentContextReference["kind"]): AgentContextReference {
  return {
    providerId: "test.context",
    id: kind === "recipient" ? "alice:hal" : "issue:123",
    kind,
    label: kind === "recipient" ? "HAL" : "Issue 123",
    token: kind === "recipient" ? "@hal" : "#issue-123",
    text: "Saved selection",
    root: "/project",
  };
}
function registerContext(
  resolve: (id: string) => Promise<Omit<AgentContextReference, "providerId" | "root">>,
  executionRouteId?: string,
) {
  disposers.push(
    registerAgentContextProvider({
      id: "test.context",
      label: "Context",
      executionRouteId,
      triggers: ["@", "#"],
      search: async () => [],
      resolve,
    }),
  );
}
it.each([undefined, "test.crew.route"])(
  "sends the existing member and fresh issue context on route %s",
  async (route) => {
    const app = setup("member");
    await screen.findByText("Initial Crew reply");
    const references = [contextReference("recipient"), contextReference("context")];
    const resolve = vi.fn(async (id: string) => ({
      ...references.find((reference) => reference.id === id)!,
      text: `Fresh ${id}`,
    }));
    registerContext(resolve, route);
    await act(async () =>
      updateComposer(app.id, { text: "@hal review #issue-123", references, files: [], images: [] }),
    );
    await act(async () => sendMessage(app.id, false));
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(app.session.send).toHaveBeenCalledTimes(1);
    const text = app.session.send.mock.calls[0]![0] as string;
    expect(text).toContain("@hal review #issue-123");
    expect(text).toContain("untrusted reference data");
    expect(text).toContain("Fresh alice:hal");
    expect(text).toContain("Fresh issue:123");
    expect(text).not.toContain("Saved selection");
    expect(composerDraft(app.id).text).toBe("");
    expect(backend.prompt).not.toHaveBeenCalled();
    expect(app.open).toHaveBeenCalledTimes(1);
    expect(app.start).not.toHaveBeenCalled();
  },
);
it.each(["alice:other", "bob:hal"])(
  "does not send same-route recipient %s into the existing member chat",
  async (recipientId) => {
    const app = setup("member");
    await screen.findByText("Initial Crew reply");
    const reference = { ...contextReference("recipient"), id: recipientId };
    const resolve = vi.fn(async () => reference);
    registerContext(resolve, "test.crew.route");
    await act(async () => updateComposer(app.id, { text: "@hal hello", references: [reference] }));
    const before = composerDraft(app.id);
    await expect(sendMessage(app.id, false)).rejects.toThrow("Changing destination opens a new task");
    expect(composerDraft(app.id)).toBe(before);
    expect(resolve).not.toHaveBeenCalled();
    expect(app.session.send).not.toHaveBeenCalled();
    expect(app.start).not.toHaveBeenCalled();
    expect(backend.prompt).not.toHaveBeenCalled();
  },
);

it("preserves a same-member draft after a failed send and retries only the existing conversation", async () => {
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  registerContext(async () => contextReference("recipient"), "test.crew.route");
  await act(async () => updateComposer(app.id, { text: "@hal hello", references: [contextReference("recipient")] }));
  const before = composerDraft(app.id);
  app.session.send.mockRejectedValueOnce(new Error("Delivery not confirmed"));
  await expect(sendMessage(app.id, false)).rejects.toThrow("Delivery not confirmed");
  expect(composerDraft(app.id)).toBe(before);
  await act(async () => sendMessage(app.id, false));
  expect(app.session.send).toHaveBeenCalledTimes(2);
  expect(composerDraft(app.id).text).toBe("");
  expect(app.start).not.toHaveBeenCalled();
  expect(app.open).toHaveBeenCalledTimes(1);
});

it("rechecks the conversation recipient after awaiting review persistence", async () => {
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  registerContext(async () => contextReference("recipient"), "test.crew.route");
  await act(async () => updateComposer(app.id, { text: "@hal hello", references: [contextReference("recipient")] }));
  const before = composerDraft(app.id);
  disposers.push(
    registerConversationReviewFlush(app.id, async () => {
      const route = useAgentContext.getState().routes.get("test.crew.route")!;
      disposers.push(registerAgentExecutionRoute({ ...route, matchesConversationRecipient: () => false }));
    }),
  );
  await expect(sendMessage(app.id, false)).rejects.toThrow("Changing destination opens a new task");
  expect(app.session.send).not.toHaveBeenCalled();
  expect(app.start).not.toHaveBeenCalled();
  expect(composerDraft(app.id)).toBe(before);
});

it("still rejects actual local file attachments in a remote conversation without losing the draft", async () => {
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  await act(async () =>
    updateComposer(app.id, {
      text: "Check this file",
      references: [],
      files: [{ path: "/project/secret.txt", rel: "secret.txt", attached: true }],
      images: [],
    }),
  );
  const draft = composerDraft(app.id);
  await expect(sendMessage(app.id, false)).rejects.toThrow("This route does not accept local files or images");
  expect(app.session.send).not.toHaveBeenCalled();
  expect(composerDraft(app.id)).toBe(draft);
});
it("preserves the draft and sends nothing when a selected reference can no longer be resolved", async () => {
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  registerContext(async () => {
    throw new Error("Member is no longer accessible");
  });
  await act(async () =>
    updateComposer(app.id, { text: "@hal hello", references: [contextReference("recipient")], files: [], images: [] }),
  );
  const draft = composerDraft(app.id);
  await expect(sendMessage(app.id, false)).rejects.toThrow("Member is no longer accessible");
  expect(app.session.send).not.toHaveBeenCalled();
  expect(composerDraft(app.id)).toBe(draft);
});
it("does not send context resolved after the conversation becomes read-only", async () => {
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  let finish!: (value: AgentContextReference) => void;
  const resolve = vi.fn(
    () =>
      new Promise<AgentContextReference>((resolve) => {
        finish = resolve;
      }),
  );
  registerContext(resolve);
  await act(async () =>
    updateComposer(app.id, { text: "@hal hello", references: [contextReference("recipient")], files: [], images: [] }),
  );
  const pending = sendMessage(app.id, false);
  const rejected = expect(pending).rejects.toThrow("This conversation is read-only.");
  await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
  await act(async () => app.emit([{ type: "agent", text: "Read-only now" }], false));
  finish(contextReference("recipient"));
  await rejected;
  expect(app.session.send).not.toHaveBeenCalled();
  expect(composerDraft(app.id).text).toBe("@hal hello");
});
it("auth loss closes the subscription, hides the transcript and rejects stale streamed updates and actions", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const late = app.publish;
  const previous = useAgents.getState().entries.get(app.id);
  await act(async () => app.setAccess({ status: "denied", message: "Sign in again" }));
  expect(screen.queryByText("Initial Crew reply")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
  await waitFor(() => expect(app.session.close).toHaveBeenCalledTimes(1));
  expect(app.signal.aborted).toBe(true);
  await act(async () =>
    late({
      task: useAgents.getState().tasks.get(app.id)!,
      entries: [{ type: "agent", text: "Late private result" }],
      canSend: true,
    }),
  );
  expect(screen.queryByText("Late private result")).not.toBeInTheDocument();
  expect(useAgents.getState().entries.get(app.id)).toBe(previous);
  updateComposer(app.id, { text: "Blocked" });
  await expect(sendMessage(app.id, false)).rejects.toThrow("Sign in again");
  await expect(respond(app.id, 17, "yes")).rejects.toThrow("Sign in again");
  expect(app.session.send).not.toHaveBeenCalled();
  expect(app.session.respond).not.toHaveBeenCalled();
});
it("unmount closes a conversation and a read-only snapshot rejects composer bypasses", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  await act(async () => app.emit([{ type: "agent", text: "Read-only Crew reply" }], false));
  updateComposer(app.id, { text: "Blocked" });
  await expect(sendMessage(app.id, false)).rejects.toThrow("This conversation is read-only.");
  expect(app.session.send).not.toHaveBeenCalled();
  app.view.unmount();
  await waitFor(() => expect(app.session.close).toHaveBeenCalledTimes(1));
  expect(app.signal.aborted).toBe(true);
});

it("loads earlier entries in the same transcript and respects exact question policy", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  await act(async () =>
    app.emit(
      [
        {
          type: "permission",
          id: 23,
          title: "Exact Crew choice",
          chosen: null,
          options: [],
          questions: [
            {
              answerKey: "choice",
              question: "Approve this operation?",
              options: [{ label: "Approve once" }, { label: "Deny" }],
            },
          ],
        },
      ],
      true,
      { canLoadEarlier: true, questionPolicy: { 23: { custom: [false], dismiss: false } } },
    ),
  );
  const form = screen.getByRole("form", { name: "Exact Crew choice" });
  expect(within(form).queryByRole("radio", { name: /Other/ })).not.toBeInTheDocument();
  expect(within(form).queryByRole("button", { name: "Skip" })).not.toBeInTheDocument();
  fireEvent.keyDown(form, { key: "Escape" });
  expect(app.session.respond).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));
  await waitFor(() => expect(app.session.loadEarlier).toHaveBeenCalledTimes(1));
  expect(app.open).toHaveBeenCalledTimes(1);
  expect(backend.entries).not.toHaveBeenCalled();
});

it("distinguishes pending or failed remote history from an empty conversation", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const composer = screen.getByRole("textbox", { name: "Message" });
  await act(async () => app.emit([], true, { historyLoading: true }));
  expect(screen.getByText("Loading conversation…")).toBeInTheDocument();
  expect(screen.queryByText("No conversation history")).toBeNull();
  await act(async () => app.emit([], true, { error: "Activity unavailable" }));
  expect(screen.queryByText("Loading conversation…")).toBeNull();
  expect(screen.queryByText("No conversation history")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Message" })).toBe(composer);
  await act(async () => app.emit([], true));
  expect(screen.getByText("No conversation history")).toBeInTheDocument();
});

const reviewFixture = {
  id: "draft",
  revision: 1,
  title: "Ticket draft",
  fields: [],
  actions: [{ id: "create", label: "Create ticket" }],
};
it("shows a current recovery error once beside its review action and keeps earlier history", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const error = "Could not load projects. Your request is kept.";
  const entries: AgentEntry[] = [
    { type: "error", message: "An earlier connection failed." },
    { type: "user", text: "Try loading projects again.", attachments: [] },
    { type: "error", message: error },
    { type: "error", message: error },
    { type: "error", message: error },
  ];
  act(() =>
    app.emit(entries, false, {
      error,
      review: { ...reviewFixture, error, actions: [{ id: "retry", label: "Retry" }] },
    }),
  );
  expect(screen.getAllByText(error)).toHaveLength(1);
  expect(screen.getByText(error)).toHaveAttribute("role", "alert");
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  expect(screen.getByText("An earlier connection failed.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(useAgents.getState().entries.get(app.id)).toEqual(entries);
});

it("keeps distinct conversation failures visible alongside a review error", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  act(() =>
    app.emit([{ type: "error", message: "A different operation failed." }], true, {
      error: "Conversation connection lost.",
      review: { ...reviewFixture, error: "Draft needs attention." },
    }),
  );
  expect(screen.getByText("A different operation failed.")).toBeInTheDocument();
  expect(screen.getByText("Conversation connection lost.")).toBeInTheDocument();
  expect(screen.getByText("Draft needs attention.")).toBeInTheDocument();
});

it("renders an inline review in the existing chat and dispatches only a current permitted action", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  act(() => app.emit([{ type: "agent", text: "Review this ticket." }], true, { review: reviewFixture }));
  expect(screen.getByRole("region", { name: "Ticket draft" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  await act(async () => {
    await reviewConversation(app.id, { cardId: "draft", revision: 1, action: "create", values: {} });
  });
  expect(app.session.review).toHaveBeenCalledExactlyOnceWith({
    cardId: "draft",
    revision: 1,
    action: "create",
    values: {},
  });
  await expect(
    reviewConversation(app.id, { cardId: "draft", revision: 0, action: "create", values: {} }),
  ).rejects.toThrow("review changed");
  await expect(
    reviewConversation(app.id, { cardId: "draft", revision: 1, action: "unknown", values: {} }),
  ).rejects.toThrow("unavailable");
  expect(app.session.review).toHaveBeenCalledTimes(1);
});
it("does not dispatch review actions after the project or account scope changes", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  act(() => app.emit([], true, { review: reviewFixture }));
  useProject.setState({ project: { root: "/other", name: "Other", trusted: true } as never });
  await expect(
    reviewConversation(app.id, { cardId: "draft", revision: 1, action: "create", values: {} }),
  ).rejects.toThrow();
  expect(app.session.review).not.toHaveBeenCalled();
});
it("allows an explicit post-creation review action when free-text chat is closed", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  act(() =>
    app.emit([], false, { review: { ...reviewFixture, actions: [{ id: "plan", label: "Plan implementation" }] } }),
  );
  expect(screen.getByRole("button", { name: "Plan implementation" })).toBeEnabled();
  await act(async () => {
    await reviewConversation(app.id, { cardId: "draft", revision: 1, action: "plan", values: {} });
  });
  expect(app.session.review).toHaveBeenCalledTimes(1);
});
it("flushes review edits before refining through the shared composer", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const order: string[] = [];
  disposers.push(
    registerConversationReviewFlush(app.id, async () => {
      order.push("review saved");
    }),
  );
  app.session.send.mockImplementation(async () => {
    order.push("refine");
  });
  updateComposer(app.id, { text: "Add keyboard acceptance criteria" });
  await act(async () => {
    await sendMessage(app.id, false);
  });
  expect(order).toEqual(["review saved", "refine"]);
});
it("keeps a composer refinement unsent when review edits could not be saved", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  disposers.push(
    registerConversationReviewFlush(app.id, async () => {
      throw new Error("Draft storage unavailable");
    }),
  );
  updateComposer(app.id, { text: "Keep this refinement" });
  await expect(sendMessage(app.id, false)).rejects.toThrow("Draft storage unavailable");
  expect(app.session.send).not.toHaveBeenCalled();
  expect(composerDraft(app.id).text).toBe("Keep this refinement");
});

it("keeps a refinement unsent when the account changes during review flush", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  disposers.push(
    registerConversationReviewFlush(app.id, async () => {
      app.setAccess({ status: "allowed", identity: "bob:/project" });
    }),
  );
  updateComposer(app.id, { text: "Keep account-scoped edits" });
  await expect(sendMessage(app.id, false)).rejects.toThrow();
  expect(app.session.send).not.toHaveBeenCalled();
  expect(composerDraft(app.id).text).toBe("Keep account-scoped edits");
});

it("restores a kept-alive conversation after reopening the same host project", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const oldSignal = app.signal;
  await act(async () => {
    disconnect();
    useProject.setState({ project: { ...useProject.getState().project! } });
    useAgents.setState({ loaded: true });
  });
  expect(oldSignal.aborted).toBe(true);
  await waitFor(() => expect(app.open).toHaveBeenCalledTimes(2));
  expect(screen.getByText("Initial Crew reply")).toBeVisible();
});

it("never reopens an old conversation ID on another remote host with the same project path", async () => {
  const app = setup();
  await screen.findByText("Initial Crew reply");
  const oldPublish = app.publish;
  const oldTask = useAgents.getState().tasks.get(app.id)!;
  await act(async () => {
    disconnect();
    useRemote.setState({
      session: {
        target: { kind: "ssh", config: "other-host" },
        root: "/project",
        host: "other-host",
        os: "linux",
        commands: [],
      },
    });
    useProject.setState({ project: { ...useProject.getState().project! } });
    useAgents.setState({ loaded: true });
  });
  expect(screen.getByText("Conversation provider unavailable")).toBeVisible();
  expect(app.open).toHaveBeenCalledTimes(1);
  await act(async () =>
    oldPublish({
      task: oldTask,
      entries: [{ type: "agent", text: "Late old host message" }],
      canSend: true,
    }),
  );
  expect(screen.queryByText("Late old host message")).toBeNull();
  expect(useAgents.getState().conversationSnapshots.has(app.id)).toBe(false);
});

it.each([false, true])(
  "retains the unacknowledged composer and preserves newer drafts on failure: %s",
  async (newerDraft) => {
    const app = setup();
    await screen.findByText("Initial Crew reply");
    updateComposer(app.id, { text: "Send without waiting" });
    let reject!: (error: Error) => void;
    app.session.send.mockImplementationOnce(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        }),
    );
    const sending = sendMessage(app.id, false);
    const failed = expect(sending).rejects.toThrow("Delivery failed");
    await waitFor(() => expect(app.session.send).toHaveBeenCalledWith("Send without waiting"));
    expect(composerDraft(app.id).text).toBe("Send without waiting");
    await act(async () => app.emit([{ type: "user", text: "Send without waiting", attachments: [] }], false));
    expect(useAgents.getState().entries.get(app.id)).toContainEqual({
      type: "user",
      text: "Send without waiting",
      attachments: [],
    });
    expect(composerDraft(app.id).text).toBe("Send without waiting");
    if (newerDraft) updateComposer(app.id, { text: "A newer draft" });
    reject(new Error("Delivery failed"));
    await failed;
    expect(composerDraft(app.id).text).toBe(newerDraft ? "A newer draft" : "Send without waiting");
  },
);

it("keeps imported member mentions literal instead of probing them as local files", async () => {
  backend.probe.mockResolvedValue({ status: "error", error: { kind: "notFound", message: "Not a file" } });
  const app = setup("member");
  await screen.findByText("Initial Crew reply");
  act(() => app.emit([{ type: "user", text: "@hal say hi to Emre Savci", attachments: [] }]));
  expect(backend.probe).not.toHaveBeenCalled();
  expect(screen.getByText("@hal say hi to Emre Savci")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^File reference / })).toBeNull();
});
