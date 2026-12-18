import { afterEach, expect, it, vi } from "vitest";
import type { AgentConversationSnapshot, AgentConversationTarget } from "@/workbench/agentConversations";
import { createCrewConversations } from "./conversations";
import {
  CrewChatError,
  CREW_CHAT,
  setCrewOrigin,
  type Attempt,
  type ChatBackend,
  type ChatOperation,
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
  cleanups.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});
async function fixture() {
  vi.useFakeTimers();
  let valid = true;
  const attempts = new Map<string, Attempt>(),
    listeners = new Set<() => void>();
  const request = vi.fn(async (_scope, op: ChatOperation) => {
    if (op.kind === "member") return { id: "merlin", name: "Merlin", can_message: true };
    if (op.kind === "shifts") return [];
    if (op.kind === "work") return { asks: [] };
    if (op.kind === "send") return { ok: true, item_id: 8, duplicate: false };
    if (op.kind === "memberAnswer") return { ok: true };
    return {};
  }) as ChatBackend["request"] & ReturnType<typeof vi.fn>;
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
  const controller = new AbortController(),
    snapshots: AgentConversationSnapshot[] = [];
  const provider = createCrewConversations(backend);
  const session = await provider.open(
    target,
    "conversation:merlin",
    (snapshot) => snapshots.push(snapshot),
    controller.signal,
  );
  cleanups.push(() => session.close());
  return {
    session,
    request,
    snapshots,
    attempts,
    controller,
    provider,
    invalidate() {
      valid = false;
      listeners.forEach((listener) => listener());
    },
    latest: () => snapshots.at(-1)!,
  };
}
it("opens an existing member in the shared task store without submitting", async () => {
  const f = await fixture();
  expect(f.latest()).toMatchObject({
    task: { id: "conversation:merlin", provider: "crew-native", title: "Merlin", status: "ready" },
    canSend: true,
  });
  expect(f.latest().task.createdMs).toBeGreaterThan(1_000_000_000_000);
  expect(f.request.mock.calls.some((call) => call[1].kind === "send")).toBe(false);
});
it("retains the exact client id across an uncertain retry and clears it only after acceptance", async () => {
  const f = await fixture();
  f.request.mockRejectedValueOnce(new Error("network interrupted"));
  await expect(f.session.send("hello")).rejects.toThrow();
  const first = f.request.mock.calls.find((call) => call[1].kind === "send")?.[1];
  expect(first).toMatchObject({ text: "hello", clientId: expect.any(String) });
  expect(f.attempts.size).toBe(1);
  await f.session.send("hello");
  const sends = f.request.mock.calls.filter((call) => call[1].kind === "send");
  expect(sends.at(-1)?.[1]).toEqual(first);
  expect(f.attempts.size).toBe(0);
  expect(f.latest().statusText).toContain("Accepted");
});
it("never resends uncertain text automatically or silently replaces it with edited text", async () => {
  const f = await fixture();
  f.request.mockRejectedValueOnce(new Error("uncertain"));
  await expect(f.session.send("original")).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(31000);
  await expect(f.session.send("edited")).rejects.toThrow("original");
  expect(f.request.mock.calls.filter((call) => call[1].kind === "send")).toHaveLength(1);
});
it("invalid acceptance preserves the attempt and account/project changes block further sends", async () => {
  const f = await fixture();
  f.request.mockResolvedValueOnce({ ok: true, item_id: 0, duplicate: false });
  await expect(f.session.send("hello")).rejects.toThrow();
  expect(f.attempts.size).toBe(1);
  f.invalidate();
  expect(f.latest().canSend).toBe(false);
  await expect(f.session.send("hello")).rejects.toThrow();
  expect(f.request.mock.calls.filter((call) => call[1].kind === "send")).toHaveLength(1);
});
it("uses the persisted pending id after closing and reopening the same conversation", async () => {
  const f = await fixture();
  f.request.mockRejectedValueOnce(new Error("uncertain"));
  await expect(f.session.send("hello")).rejects.toThrow();
  const first = f.request.mock.calls.find((call) => call[1].kind === "send")?.[1];
  f.session.close();
  const session = await f.provider.open(target, "conversation:merlin", () => {}, new AbortController().signal);
  cleanups.push(() => session.close());
  await session.send("hello");
  expect(f.request.mock.calls.filter((call) => call[1].kind === "send").at(-1)?.[1]).toEqual(first);
});
it("enforces UTF-8 bytes before any write", async () => {
  const f = await fixture();
  await expect(f.session.send("漢".repeat(5334))).rejects.toThrow("16000");
  expect(f.request.mock.calls.some((call) => call[1].kind === "send")).toBe(false);
});
it("retains an earlier uncertain client id when an explicit retry is rejected before dispatch", async () => {
  const f = await fixture();
  f.request.mockRejectedValueOnce(new Error("lost receipt"));
  await expect(f.session.send("hello")).rejects.toThrow();
  f.request.mockRejectedValueOnce(new CrewChatError(401));
  await expect(f.session.send("hello")).rejects.toThrow();
  await f.session.send("hello");
  const sends = f.request.mock.calls.filter((call) => call[1].kind === "send");
  expect(new Set(sends.map((call) => call[1].clientId)).size).toBe(1);
});
it("projects open member capability asks into interactive cards and submits preset, custom or dismiss answers", async () => {
  const f = await fixture();
  f.request.mockImplementation(async (_scope, op: ChatOperation) => {
    if (op.kind === "member") return { id: "merlin", name: "Merlin", can_message: true };
    if (op.kind === "shifts") return [];
    if (op.kind === "work")
      return {
        asks: [
          {
            id: "crw_49VDjCsuyfaU",
            kind: "capability",
            state: "open",
            text: "To message Ahmet Can Güfrost (@ahmetcan.guven)",
            options: ["Give it", "Not now"],
            member_id: "merlin",
            can_answer: true,
            can_dismiss: true,
          },
        ],
      };
    if (op.kind === "memberAnswer") return { ok: true };
    return {};
  });
  await f.session.reload();
  expect(f.latest().task.status).toBe("needsInput");
  const askEntry = f.latest().entries.find((e) => e.type === "permission");
  expect(askEntry).toMatchObject({
    type: "permission",
    chosen: null,
    questions: [
      {
        question: "To message Ahmet Can Güfrost (@ahmetcan.guven)",
        options: [
          { label: "Give it", description: "" },
          { label: "Not now", description: "" },
        ],
      },
    ],
  });
  await f.session.respond(askEntry!.id, JSON.stringify({ 0: ["Give it"] }));
  expect(f.request.mock.calls.find((call) => call[1].kind === "memberAnswer")?.[1]).toEqual({
    kind: "memberAnswer",
    memberId: "merlin",
    askId: "crw_49VDjCsuyfaU",
    answers: [["Give it"]],
  });
  expect(f.latest().entries.find((e) => e.type === "permission")).toMatchObject({ chosen: "Give it" });
});
it("projects supervisor CrewAsk without explicit can_answer and publishes verified member avatar PNG", async () => {
  const avatarDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const f = await fixture();
  f.request.mockImplementation(async (_scope, op: ChatOperation) => {
    if (op.kind === "member")
      return {
        id: "merlin",
        name: "Merlin",
        supervisor: "alice",
        avatar_url: "/crew-avatars/merlin-a1b2c3d4.png",
        can_message: true,
      };
    if (op.kind === "memberAvatar") return { avatarDataUrl };
    if (op.kind === "shifts") return [];
    if (op.kind === "work")
      return {
        asks: [
          {
            id: "crw_oxhoh72R28nJ",
            kind: "question",
            channel: "slack",
            to: [],
            ladder: [{ to: "@alice", state: "asked", asked_at: "2026-11-20T18:00:00Z" }],
            state: "open",
            text: "Which should I set up first on the Builder Platform repos?",
            options: [],
            member_id: "merlin",
          },
        ],
      };
    if (op.kind === "memberAnswer") return { ok: true };
    return {};
  });
  await f.session.reload();
  await vi.waitFor(() => expect(f.latest().avatarDataUrl).toBe(avatarDataUrl));
  expect(f.latest().task.status).toBe("needsInput");
  const askEntry = f.latest().entries.find((e) => e.type === "permission");
  expect(askEntry).toMatchObject({
    type: "permission",
    chosen: null,
  });
  await f.session.respond(askEntry!.id, JSON.stringify({ 0: ["Start with daily issue triage"] }));
  expect(f.request.mock.calls.find((call) => call[1].kind === "memberAnswer")?.[1]).toEqual({
    kind: "memberAnswer",
    memberId: "merlin",
    askId: "crw_oxhoh72R28nJ",
    text: "Start with daily issue triage",
  });
});
