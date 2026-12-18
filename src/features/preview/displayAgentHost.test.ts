import { beforeEach, expect, it, vi } from "vitest";
import { displayAgentControl, type DisplayAgentBinding } from "@/workbench/displayAgentControl";
import { createDisplayAgentHost, type DisplayAgentPort } from "./displayAgentHost";
import { displayAgentIdentity } from "./displayAgentIdentity";
const binding: DisplayAgentBinding = {
  providerId: "app-window",
  targetId: "7",
  projectSessionId: "p",
  scopeEpoch: 1,
  sessionId: "s",
  controlEpoch: 10,
  geometryRevision: 1,
  frameSequence: 1,
  width: 400,
  height: 300,
};
const session = () => ({
  id: "s",
  window: { id: 7, app: "Fixture", title: "Fixture", width: 400, height: 300 },
  interactive: true,
  controlEpoch: binding.controlEpoch,
});
const grant = () => ({ sessionId: "s", expectedSession: "p", scopeEpoch: 1, intent: 1 });
const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const event = () =>
  JSON.stringify({
    ...binding,
    origin: "agent",
    eventSequence: 1,
    actionId: "one",
    action: "click",
    phase: "pending",
    point: { x: 0.5, y: 0.5 },
  });
beforeEach(() => {
  displayAgentControl.reset();
  binding.controlEpoch++;
});
it("buffers actual host events until the granted session is bound; never grants automatically", async () => {
  let receive!: (event: string) => void;
  const pending = deferred<ReturnType<typeof session>>();
  const port: DisplayAgentPort = {
    resume: vi.fn((_grant, fn) => {
      receive = fn;
      return pending.promise;
    }),
    revoke: vi.fn(async () => {}),
  };
  const status = vi.fn(),
    host = createDisplayAgentHost(port, status);
  expect(port.resume).not.toHaveBeenCalled();
  const run = host.resume(
    grant(),
    () => true,
    () => displayAgentControl.bind(binding),
    () => 2,
  );
  receive(event());
  expect(displayAgentControl.getSnapshot().activity).toBeNull();
  pending.resolve(session());
  await run;
  expect(displayAgentControl.getSnapshot().activity?.phase).toBe("pending");
  expect(status).toHaveBeenLastCalledWith("active");
  await host.takeover(() => 2);
});
it("human takeover sends a newer intent, shares its barrier and cannot revive on late grant reply", async () => {
  const pending = deferred<ReturnType<typeof session>>(),
    stopped = deferred<void>();
  const port: DisplayAgentPort = { resume: vi.fn(() => pending.promise), revoke: vi.fn(() => stopped.promise) };
  const status = vi.fn(),
    host = createDisplayAgentHost(port, status),
    apply = vi.fn(),
    next = vi.fn(() => 2);
  const resume = host.resume(grant(), () => true, apply, next);
  const first = host.takeover(next),
    second = host.takeover(next);
  expect(first).toBe(second);
  expect(port.revoke).toHaveBeenCalledExactlyOnceWith("s", 2);
  pending.resolve(session());
  await resume;
  expect(apply).not.toHaveBeenCalled();
  expect(host.needsTakeover()).toBe(true);
  stopped.resolve();
  await first;
  expect(status).toHaveBeenLastCalledWith("idle");
  expect(host.needsTakeover()).toBe(false);
});
it("failed revocation remains retryable and never claims human control", async () => {
  const port: DisplayAgentPort = {
    resume: vi.fn(async () => session()),
    revoke: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined),
  };
  const status = vi.fn(),
    host = createDisplayAgentHost(port, status);
  await host.resume(
    grant(),
    () => true,
    () => displayAgentControl.bind(binding),
    () => 2,
  );
  await expect(host.takeover(() => 2)).rejects.toThrow("offline");
  expect(host.needsTakeover()).toBe(true);
  expect(status).toHaveBeenLastCalledWith("stopping");
  await host.takeover(() => 3);
  expect(host.needsTakeover()).toBe(false);
});
it("malformed or oversized channel data revokes the scoped backend lease", async () => {
  let receive!: (event: string) => void;
  const port: DisplayAgentPort = {
    resume: vi.fn(async (_grant, fn) => {
      receive = fn;
      return session();
    }),
    revoke: vi.fn(async () => {}),
  };
  const host = createDisplayAgentHost(port, vi.fn());
  await host.resume(
    grant(),
    () => true,
    () => displayAgentControl.bind(binding),
    () => 2,
  );
  receive("x".repeat(4097));
  await Promise.resolve();
  await Promise.resolve();
  expect(port.revoke).toHaveBeenCalledWith("s", 2);
  receive(event());
  expect(displayAgentControl.getSnapshot().activity).toBeNull();
});
it("a project transition revokes and ignores late events instead of rebinding the replacement", async () => {
  let receive!: (event: string) => void,
    current = true;
  const port: DisplayAgentPort = {
    resume: vi.fn(async (_grant, fn) => {
      receive = fn;
      return session();
    }),
    revoke: vi.fn(async () => {}),
  };
  const host = createDisplayAgentHost(port, vi.fn());
  await host.resume(
    grant(),
    () => current,
    () => displayAgentControl.bind(binding),
    () => 2,
  );
  current = false;
  receive(event());
  await Promise.resolve();
  expect(port.revoke).toHaveBeenCalledWith("s", 2);
  expect(displayAgentControl.getSnapshot().activity).toBeNull();
});
it("V2 simulator identities never fall back to synthetic native window id zero", () => {
  expect(displayAgentIdentity({ window: { id: 7 } })).toEqual({ providerId: "app-window", targetId: "7" });
  expect(displayAgentIdentity({ window: { id: 0 }, simulator: "android" })).toBeNull();
  expect(
    displayAgentIdentity({ window: { id: 0 }, simulator: "android", targetId: "android:8:emulator-5554" }),
  ).toEqual({ providerId: "android-emulator", targetId: "android:8:emulator-5554" });
  expect(displayAgentIdentity({ window: { id: 0 }, simulator: "ios", targetId: "ios:fixed" })).toBeNull();
});
