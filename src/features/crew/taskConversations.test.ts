import { afterEach, expect, it, vi } from "vitest";
import {
  agentConversationId,
  type AgentConversationSnapshot,
  type AgentConversationTarget,
} from "@/workbench/agentConversations";
import { createCrewConversations } from "./conversations";
import {
  CREW_CHAT,
  setCrewOrigin,
  CrewChatError,
  type Attempt,
  type ChatBackend,
  type ChatOperation,
  type ChatScope,
} from "./chatProtocol";

const CREW_ORIGIN = "https://crew.example.test";
setCrewOrigin(CREW_ORIGIN);
const target: AgentConversationTarget = {
  providerId: CREW_CHAT,
  kind: "task",
  id: "task-7",
  root: "/project",
  account: "alice",
  origin: CREW_ORIGIN,
};
const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((close) => close());
  vi.useRealTimers();
});
const event = (id: number, kind: string, text: string, extra: Record<string, unknown> = {}) => ({
  type: "event",
  id,
  event: { kind, text, ...extra },
});
async function fixture(initial: unknown[] = []) {
  vi.useFakeTimers();
  let valid = true;
  const listeners = new Set<() => void>(),
    attempts = new Map<string, Attempt>();
  const snapshots: AgentConversationSnapshot[] = [],
    pending: unknown[] = [];
  const data: Record<string, unknown> = {
    task: {
      id: target.id,
      title: "Repair request handling",
      prompt: "Fix the request",
      state: "RUNNING",
      model: "model-a",
      created_at: "2026-11-19T07:00:00Z",
      updated_at: "2026-11-19T07:05:00Z",
    },
    is_owner: true,
    can_message: true,
    can_refine: false,
    can_answer: true,
  };
  let writeFailure: unknown,
    receipt: unknown = { ok: true },
    polls = 0;
  const request = vi.fn(async (_scope: ChatScope, op: ChatOperation) => {
    if (op.kind === "task") return data;
    if (op.kind === "taskSend" || op.kind === "taskAnswer") {
      if (writeFailure) throw writeFailure;
      return receipt;
    }
    if (op.kind === "streamPoll") {
      polls++;
      return {
        generation: "document",
        batch: polls,
        events: polls === 1 ? [...initial, { type: "replayed" }] : pending.splice(0),
      };
    }
    return {};
  });
  const backend: ChatBackend = {
    request,
    valid: () => valid,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    attempt: (key) => attempts.get(key),
    saveAttempt(key, attempt) {
      if (attempt) attempts.set(key, attempt);
      else attempts.delete(key);
    },
  };
  const provider = createCrewConversations(backend),
    controller = new AbortController();
  const session = await provider.open(
    target,
    agentConversationId(target),
    (snapshot) => snapshots.push(snapshot),
    controller.signal,
  );
  cleanups.push(session.close);
  await vi.advanceTimersByTimeAsync(0);
  return {
    session,
    data,
    backend,
    provider,
    request,
    pending,
    attempts,
    snapshots,
    controller,
    latest: () => snapshots.at(-1)!,
    failure: (value: unknown) => {
      writeFailure = value;
    },
    receipt: (value: unknown) => {
      receipt = value;
    },
    invalidate() {
      valid = false;
      listeners.forEach((listener) => listener());
    },
    async reopen() {
      session.close();
      const next = await provider.open(
        target,
        agentConversationId(target),
        (snapshot) => snapshots.push(snapshot),
        new AbortController().signal,
      );
      cleanups.push(next.close);
      return next;
    },
  };
}
it("opens a standalone task with its prompt, metadata and live native history without writing", async () => {
  const f = await fixture([event(1, "text", "Investigating")]);
  expect(f.latest()).toMatchObject({
    task: {
      id: agentConversationId(target),
      title: "Repair request handling",
      provider: "crew-native",
      status: "running",
      model: "model-a",
      createdMs: Date.parse("2026-11-19T07:00:00Z"),
      updatedMs: Date.parse("2026-11-19T07:05:00Z"),
    },
    entries: [
      { type: "user", text: "Fix the request" },
      { type: "agent", text: "Investigating" },
    ],
    canSend: true,
    historyLoading: false,
  });
  expect(f.request.mock.calls.some(([, op]) => ["taskSend", "taskAnswer", "send"].includes(op.kind))).toBe(false);
  f.pending.push(event(2, "text", "Fixed"));
  (f.data.task as Record<string, unknown>).state = "DONE";
  f.data.can_message = false;
  f.pending.push(event(3, "status", "done"));
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.latest().task.status).toBe("ready");
  expect(f.latest().canSend).toBe(false);
  expect(f.latest().entries.some((entry) => entry.type === "agent" && entry.text === "Fixed")).toBe(true);
});
it("does not duplicate a replayed initial prompt and routes replies only to the task", async () => {
  const f = await fixture([event(1, "user", "Fix the request"), event(2, "text", "Working")]);
  expect(f.latest().entries.filter((entry) => entry.type === "user")).toHaveLength(1);
  await f.session.send("Add a regression check");
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskSend").map(([, op]) => op)).toEqual([
    { kind: "taskSend", taskId: target.id, text: "Add a regression check", mode: "message" },
  ]);
  expect(f.request.mock.calls.some(([, op]) => op.kind === "send")).toBe(false);
  expect(f.attempts.size).toBe(0);
});
it("shows Crew's system result document as the native final result", async () => {
  const f = await fixture([event(1, "system", "## Result\nThe request handler is fixed.", { status: "result" })]);
  expect(f.latest().entries[1]).toEqual({ type: "agent", text: "## Result\nThe request handler is fixed." });
  expect(f.latest().entryPresentation?.[1]).toBe("result");
});
it("requires an explicit refinement choice for completed result tasks", async () => {
  const f = await fixture();
  (f.data.task as Record<string, unknown>).state = "DONE";
  f.data.can_message = false;
  f.data.can_refine = true;
  await f.session.reload();
  expect(f.latest().canSend).toBe(false);
  await expect(f.session.send("Refine this")).rejects.toThrow();
  const card = f.latest().review!;
  await f.session.review!({ cardId: card.id, revision: card.revision, action: "refine", values: {} });
  expect(f.latest().canSend).toBe(true);
  await f.session.send("Refine this");
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskSend").at(-1)?.[1]).toMatchObject({
    mode: "rework",
    text: "Refine this",
  });
  expect(f.latest().canSend).toBe(false);
});
it("allows completed MR followups only when Crew explicitly grants message capability", async () => {
  const f = await fixture();
  (f.data.task as Record<string, unknown>).state = "DONE";
  await f.session.reload();
  await f.session.send("Address the review");
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskSend").at(-1)?.[1]).toMatchObject({
    mode: "message",
  });
  f.data.is_owner = false;
  await f.session.reload();
  expect(f.latest().canSend).toBe(false);
  await expect(f.session.send("Again")).rejects.toThrow();
});
it("persists uncertain task delivery across reopening and never retries the POST automatically", async () => {
  const f = await fixture();
  f.failure(new CrewChatError(0));
  await expect(f.session.send("Do this once")).rejects.toThrow("Check the task");
  expect(f.attempts.size).toBe(1);
  expect(f.latest().canSend).toBe(false);
  const next = await f.reopen();
  await vi.advanceTimersByTimeAsync(31000);
  await expect(next.send("Do this once")).rejects.toThrow("Check the task");
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskSend")).toHaveLength(1);
  const card = f.latest().review!;
  await next.review!({ cardId: card.id, revision: card.revision, action: "checked", values: {} });
  expect(f.attempts.size).toBe(0);
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskSend")).toHaveLength(1);
});
it("clears a definitive rejection but retains a malformed acceptance", async () => {
  const f = await fixture();
  f.failure(new CrewChatError(409));
  await expect(f.session.send("Follow up")).rejects.toThrow();
  expect(f.attempts.size).toBe(0);
  f.failure(undefined);
  f.receipt({ ok: "true" });
  await expect(f.session.send("Follow up")).rejects.toThrow("Check the task");
  expect(f.attempts.size).toBe(1);
});
it("clears private history on account changes and blocks further writes", async () => {
  const f = await fixture([event(1, "text", "Private task response")]);
  f.invalidate();
  expect(f.latest().entries).toEqual([]);
  expect(f.latest().canSend).toBe(false);
  await expect(f.session.send("Follow up")).rejects.toThrow();
  expect(f.request.mock.calls.some(([, op]) => op.kind === "taskSend")).toBe(false);
});
it("retains the pending task write if account access changes after a receipt", async () => {
  const f = await fixture();
  const original = f.request.getMockImplementation()!;
  f.request.mockImplementation(async (scope, operation) => {
    const response = await original(scope, operation);
    if (operation.kind === "taskSend") f.invalidate();
    return response;
  });
  await expect(f.session.send("Follow up once")).rejects.toThrow("Check the task");
  expect(f.attempts.size).toBe(1);
  expect(f.latest().entries).toEqual([]);
  expect(f.request.mock.calls.filter(([, operation]) => operation.kind === "taskSend")).toHaveLength(1);
});
it("renders structured questions in the native form and sends validated answers once", async () => {
  const ask = {
    id: "question-1",
    type: "question",
    title: "Choose implementation",
    questions: [
      { question: "Approach?", options: [{ label: "Small patch", description: "Keep the interface" }], custom: false },
      { question: "Checks?", options: [{ label: "Unit" }, { label: "Browser" }], multiple: true, custom: true },
    ],
  };
  const f = await fixture([event(1, "ask", "", { ask })]);
  const entry = f.latest().entries.find((entry) => entry.type === "permission");
  expect(entry).toMatchObject({
    id: 1,
    chosen: null,
    questions: [
      { answerKey: "0", question: "Approach?" },
      { answerKey: "1", multiSelect: true },
    ],
  });
  expect(f.latest().questionPolicy).toEqual({ 1: { custom: [false, true], dismiss: true } });
  expect(f.latest().task.status).toBe("needsInput");
  await expect(f.session.respond(1, JSON.stringify({ 0: ["Unlisted"], 1: ["Unit"] }))).rejects.toThrow();
  await f.session.respond(1, JSON.stringify({ 0: ["Small patch"], 1: ["Unit", "Manual"] }));
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskAnswer").at(-1)?.[1]).toEqual({
    kind: "taskAnswer",
    taskId: target.id,
    askId: "question-1",
    answers: [["Small patch"], ["Unit", "Manual"]],
  });
  await expect(f.session.respond(1, JSON.stringify({ 0: ["Small patch"], 1: ["Unit"] }))).rejects.toThrow();
  expect(f.latest().entries.find((entry) => entry.type === "permission")).toMatchObject({
    chosen: "Small patch · Unit, Manual",
  });
  expect(f.latest().task.status).toBe("running");
});
it("honors answered events and does not invent permission dismissal", async () => {
  const ask = { id: "approval-1", type: "permission", title: "Continue?", options: ["Allow", "Deny"] };
  const f = await fixture([event(4, "ask", "", { ask })]);
  expect(f.latest().questionPolicy).toEqual({ 4: { custom: [false], dismiss: false } });
  await expect(f.session.respond(4, "reject")).rejects.toThrow();
  f.pending.push(event(5, "ask", "Deny", { status: "answered", ask: { id: "approval-1" } }));
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.latest().entries.filter((entry) => entry.type === "permission")).toHaveLength(1);
  expect(f.latest().entries.find((entry) => entry.type === "permission")).toMatchObject({ id: 4, chosen: "Deny" });
  await expect(f.session.respond(4, JSON.stringify({ 0: ["Allow"] }))).rejects.toThrow();
});
it("restores an accepted answer after reopening before the offline device emits answered", async () => {
  const ask = { id: "question-queued", type: "question", title: "Which check?", options: ["Unit", "Browser"] };
  const f = await fixture([event(1, "ask", "", { ask })]);
  await f.session.respond(1, JSON.stringify({ 0: ["Unit"] }));
  f.pending.push(event(1, "ask", "", { ask }));
  const next = await f.reopen();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.latest().entries.find((entry) => entry.type === "permission")).toMatchObject({ id: 1, chosen: "Unit" });
  await expect(next.respond(1, JSON.stringify({ 0: ["Browser"] }))).rejects.toThrow();
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskAnswer")).toHaveLength(1);
  f.pending.push(event(2, "ask", "", { ask: { ...ask, id: "question-new" } }));
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.latest().entries.find((entry) => entry.type === "permission" && entry.id === 2)).toMatchObject({
    chosen: null,
  });
});
it("keeps observer and crew approvals read-only and prevents oversized writes", async () => {
  const f = await fixture([
    event(1, "ask", "", {
      ask: { id: "crw_approval", type: "permission", title: "Approve crew?", options: ["Allow"] },
    }),
  ]);
  expect(f.latest().entries.some((entry) => entry.type === "permission")).toBe(false);
  await expect(f.session.respond(1, JSON.stringify({ 0: ["Allow"] }))).rejects.toThrow();
  await expect(f.session.send("漢".repeat(5334))).rejects.toThrow("16000");
  expect(f.request.mock.calls.some(([, op]) => ["taskSend", "taskAnswer"].includes(op.kind))).toBe(false);
});
