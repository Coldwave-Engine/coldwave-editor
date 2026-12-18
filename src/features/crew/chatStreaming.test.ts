import { afterEach, expect, it, vi } from "vitest";
import type { AgentConversationSnapshot, AgentConversationTarget } from "@/workbench/agentConversations";
import { createCrewConversations } from "./conversations";
import {
  CREW_CHAT,
  setCrewOrigin,
  CrewChatError,
  type ChatBackend,
  type ChatOperation,
  type ChatScope,
} from "./chatProtocol";
const CREW_ORIGIN = "https://crew.example.test";
setCrewOrigin(CREW_ORIGIN);
const target: AgentConversationTarget = {
  providerId: CREW_CHAT,
  kind: "member",
  id: "merlin",
  root: "/project",
  account: "alice",
  origin: CREW_ORIGIN,
};
const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((close) => close());
  vi.useRealTimers();
});
async function fixture(
  poll: (
    state: { task: string; after: number; polls: number },
    op: Extract<ChatOperation, { kind: "streamPoll" }>,
  ) => unknown,
  memberState = "working",
  shiftState = "RUNNING",
) {
  vi.useFakeTimers();
  const streams = new Map<string, { task: string; after: number; polls: number }>(),
    snapshots: AgentConversationSnapshot[] = [];
  const request = vi.fn(async (_scope: ChatScope, op: ChatOperation) => {
    if (op.kind === "member")
      return { id: "merlin", name: "Merlin", state: memberState, can_message: true, shift_task_id: "current" };
    if (op.kind === "shifts")
      return [
        { id: "current", state: shiftState },
        { id: "earlier", state: "DONE" },
      ];
    if (op.kind === "task") return { task: { id: op.taskId, state: shiftState } };
    if (op.kind === "streamStart") {
      streams.set(op.subscriptionId, { task: op.taskId, after: op.after, polls: 0 });
      return {};
    }
    if (op.kind === "streamStop") {
      streams.delete(op.subscriptionId);
      return {};
    }
    if (op.kind === "streamPoll") {
      const state = streams.get(op.subscriptionId)!;
      state.polls++;
      return poll(state, op);
    }
    return {};
  });
  const backend: ChatBackend = {
    request,
    valid: () => true,
    subscribe: () => () => {},
    attempt: () => undefined,
    saveAttempt: () => {},
  };
  const session = await createCrewConversations(backend).open(
    target,
    "chat",
    (value) => snapshots.push(value),
    new AbortController().signal,
  );
  cleanups.push(session.close);
  await vi.advanceTimersByTimeAsync(0);
  return { session, request, snapshots, latest: () => snapshots.at(-1)! };
}
const batch = (id: number, events: unknown[]) => ({ generation: "document", batch: id, events });
const event = (id: number, text: string, delta = false) => ({
  type: "event",
  id,
  event: { kind: "text", text, part_id: `part-${id}`, delta },
});
it("does not append a retained delta batch twice and resumes an interrupted stream after its durable cursor", async () => {
  const f = await fixture((state) => {
    if (state.after === 1) return batch(state.polls, [event(2, "final"), { type: "replayed" }]);
    if (state.polls < 3) return batch(1, [event(1, "saved"), event(2, "partial", true)]);
    throw new CrewChatError(409);
  });
  expect(f.latest().entries).toContainEqual({ type: "agent", text: "partial" });
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.latest().entries.filter((entry) => "text" in entry && entry.text === "partial")).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(f.request.mock.calls.filter((call) => call[1].kind === "streamStart").at(-1)?.[1]).toMatchObject({ after: 1 });
  expect(f.latest().entries).toContainEqual({ type: "agent", text: "final" });
  expect(f.latest().historyLoading).toBe(false);
});
it("reconnects an unfinished replay that makes no progress for45seconds", async () => {
  const f = await fixture((state) => batch(state.polls, []));
  await vi.advanceTimersByTimeAsync(48000);
  expect(f.request.mock.calls.filter((call) => call[1].kind === "streamStart").length).toBeGreaterThan(1);
});
it("loads earlier replay pages beyond5000events without acknowledging the new page prematurely", async () => {
  const acknowledgements: unknown[] = [];
  const f = await fixture((state, op) => {
    if (state.task === "current") return batch(state.polls, [{ type: "replayed" }]);
    if (state.after === 5000) {
      acknowledgements.push(op.ack);
      return batch(1, [event(5001, "last"), { type: "replayed" }]);
    }
    if (state.polls > 25) return batch(26, [{ type: "replayed" }]);
    return batch(
      state.polls,
      Array.from({ length: 200 }, (_, index) => event((state.polls - 1) * 200 + index + 1, "history")),
    );
  });
  const loading = f.session.loadEarlier!();
  await vi.advanceTimersByTimeAsync(7000);
  await loading;
  expect(acknowledgements[0]).toBeNull();
  expect(f.latest().entries.some((entry) => "text" in entry && entry.text === "last")).toBe(true);
  expect(f.latest().canLoadEarlier).toBe(false);
});
it("keeps earlier-history progress across repeated native buffer overflow", async () => {
  const f = await fixture((state) => {
    if (state.task === "current") return batch(state.polls, [{ type: "replayed" }]);
    if (state.polls > 1) throw new CrewChatError(409);
    const size = Math.min(200, 450 - state.after);
    return batch(1, [
      ...Array.from({ length: size }, (_, index) => event(state.after + index + 1, "history")),
      ...(state.after + size === 450 ? [{ type: "replayed" }] : []),
    ]);
  });
  expect(f.latest().task.status).toBe("running");
  const loading = f.session.loadEarlier!();
  await vi.advanceTimersByTimeAsync(1000);
  await loading;
  expect(
    f.request.mock.calls
      .filter((call) => call[1].kind === "streamStart" && call[1].taskId === "earlier")
      .map((call) => call[1]),
  ).toMatchObject([{ after: 0 }, { after: 200 }, { after: 400 }]);
  expect(f.latest().entries.filter((entry) => "text" in entry && entry.text === "history")).toHaveLength(450);
});

it.each([
  ["offline", "ready"],
  ["sleeping", "ready"],
  ["paused", "ready"],
  ["held", "ready"],
  ["working", "running"],
  ["starting", "running"],
  ["failed", "failed"],
])(
  "uses the member's %s state instead of treating a parked shift as an unanswered question",
  async (memberState, expected) => {
    const f = await fixture((state) => batch(state.polls, [{ type: "replayed" }]), memberState, "AWAITING_USER");
    expect(f.latest().task.status).toBe(expected);
    expect(f.latest().task.status).not.toBe("needsInput");
  },
);

it("backs off exponentially on repeated stream failures and resets after recovery", async () => {
  let failPolls = true;
  const f = await fixture((state) => {
    if (failPolls) throw new CrewChatError(502);
    return batch(state.polls, [event(1, "recovered"), { type: "replayed" }]);
  });
  const starts = () => f.request.mock.calls.filter((call) => call[1].kind === "streamStart").length;
  expect(starts()).toBe(1);

  // First retry at 2s
  await vi.advanceTimersByTimeAsync(1999);
  expect(starts()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(starts()).toBe(2);

  // Second retry backs off to 4s
  await vi.advanceTimersByTimeAsync(3999);
  expect(starts()).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(starts()).toBe(3);

  // Third retry backs off to 8s and recovers
  failPolls = false;
  await vi.advanceTimersByTimeAsync(7999);
  expect(starts()).toBe(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(starts()).toBe(4);
  expect(f.latest().entries).toContainEqual({ type: "agent", text: "recovered" });

  // After recovery, closing cancels any pending timers cleanly
  f.session.close();
  await vi.advanceTimersByTimeAsync(60000);
  expect(starts()).toBe(4);
});
