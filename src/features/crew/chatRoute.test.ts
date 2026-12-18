import { expect, it, vi } from "vitest";
import { agentContextText } from "@/workbench/agentContext";
import { createCrewRoute } from "./chatRoute";
import type { Attempt, ChatBackend, ChatOperation, ChatScope } from "./chatProtocol";
function fixture() {
  let scope: ChatScope = { root: "/project", account: "alice" };
  const attempts = new Map<string, Attempt>();
  const request = vi.fn(async (_scope: ChatScope, operation: ChatOperation) => {
    if (operation.kind === "members")
      return {
        members: [
          { id: "merlin", name: "Merlin", can_message: true },
          { id: "read-only", can_message: false },
        ],
      };
    if (operation.kind === "member") return { id: "merlin", can_message: true };
    if (operation.kind === "send") return { ok: true, item_id: 7, duplicate: false };
    return {};
  });
  const backend: ChatBackend = {
    request,
    valid: (value) => value.account === scope.account && value.root === scope.root,
    subscribe: () => () => {},
    attempt: (key) => attempts.get(key),
    saveAttempt: (key, value) => {
      if (value) attempts.set(key, value);
      else attempts.delete(key);
    },
  };
  return {
    route: createCrewRoute(backend, () => scope),
    request,
    changeAccount: () => {
      scope = { ...scope, account: "bob" };
    },
  };
}
const signal = () => new AbortController().signal;
it("enables Local Crew through its established destination id and requires a deliberate member choice", async () => {
  const f = fixture(),
    config = await f.route.configure!({ root: "/project", values: {}, signal: signal() });
  expect(f.route).toMatchObject({
    id: "coldwave.crew.member",
    label: "Local Crew",
    providerId: "crew-native",
    replaces: ["coldwave.crew.local"],
  });
  expect(config.ready).toBe(false);
  expect(config.values.memberId).toBe("");
  expect(config.fields[0]?.options).toEqual([
    { value: "", label: "Choose a Crew member" },
    { value: "merlin", label: "Merlin" },
  ]);
  expect(f.request.mock.calls.some((call) => call[1].kind === "send")).toBe(false);
});
it("opens the stable shared conversation before exactly one deliberate submission", async () => {
  const f = fixture(),
    config = await f.route.configure!({ root: "/project", values: { memberId: "merlin" }, signal: signal() });
  const pending = vi.fn(async () => {
    expect(f.request.mock.calls.some((call) => call[1].kind === "send")).toBe(false);
  });
  const target = await f.route.start!({
    root: "/project",
    text: "hello",
    references: [],
    requestId: "stable-id",
    options: config.values,
    optionsContext: config.context,
    signal: signal(),
    onPending: pending,
  });
  expect(target).toMatchObject({
    providerId: "crew.native",
    kind: "member",
    id: "merlin",
    account: "alice",
    root: "/project",
  });
  expect(pending).toHaveBeenCalledExactlyOnceWith(target);
  expect(f.request.mock.calls.filter((call) => call[1].kind === "send")).toEqual([
    [
      { root: "/project", account: "alice" },
      {
        kind: "send",
        memberId: "merlin",
        text: "hello" + agentContextText([], "stable-id", "coldwave.crew.member"),
        clientId: "stable-id",
      },
      expect.any(AbortSignal),
    ],
  ]);
});
it("clears a stale account's selection and refuses its send without retargeting", async () => {
  const f = fixture(),
    config = await f.route.configure!({ root: "/project", values: { memberId: "merlin" }, signal: signal() });
  f.changeAccount();
  await expect(
    f.route.start!({
      root: "/project",
      text: "hello",
      references: [],
      requestId: "stable-id",
      options: config.values,
      optionsContext: config.context,
      signal: signal(),
    }),
  ).rejects.toThrow("again");
  const refreshed = await f.route.configure!({
    root: "/project",
    values: config.values,
    context: config.context,
    signal: signal(),
  });
  expect(refreshed).toMatchObject({ ready: false, values: { memberId: "" } });
  expect(f.request.mock.calls.some((call) => call[1].kind === "send")).toBe(false);
});

it("reports a missing server with the shared not-connected wording before any request", async () => {
  const { denied, setCrewOrigin } = await import("./chatProtocol");
  setCrewOrigin("");
  expect(denied().message).toBe("Not connected: set a server in Settings");
  setCrewOrigin("https://crew.example.test");
  expect(denied().message).toBe("Crew access changed. Reconnect your account.");
});
