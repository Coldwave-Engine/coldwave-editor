import { describe, expect, it, vi } from "vitest";
import { FRAME_TAG, frameDocument } from "./frame";

interface DocumentApi {
  get(): Promise<unknown>;
  onChange(fn: (value: unknown) => void): () => void;
  onFlush(fn: (value: unknown) => Promise<void>): () => void;
  onCheckpoint(fn: (value: { signal: AbortSignal }) => Promise<void>): () => void;
  onRequest(fn: (value: { signal: AbortSignal }) => Promise<string>): () => void;
}
function setup() {
  const posted: Record<string, unknown>[] = [];
  const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
  const handlers = new Map<string, (event: { source: object; data: object }) => void>();
  const child = {
    parent,
    openidea: undefined as { document: DocumentApi } | undefined,
    addEventListener: (name: string, fn: (event: { source: object; data: object }) => void) => handlers.set(name, fn),
  };
  const script = /<script>([\s\S]*)<\/script>/.exec(frameDocument("", { dark: true, vars: {} }))![1]!;
  new Function("window", "document", script)(child, { documentElement: document.createElement("html") });
  const send = (data: object) => handlers.get("message")!({ source: parent, data: { tag: FRAME_TAG, ...data } });
  return { api: child.openidea!.document, posted, send };
}

describe("production frame lifecycle protocol", () => {
  it("ignores another instance's replies, preserves error codes, and releases subscriptions", async () => {
    const { api, posted, send } = setup();
    const changed = vi.fn();
    const off = api.onChange(changed);
    const result = api.get();
    const call = posted.at(-1)!;
    send({ instance: "previous-frame", reply: call.call, value: "wrong" });
    send({ instance: call.instance, reply: call.call, error: "translated stale error", code: "stale" });
    await expect(result).rejects.toMatchObject({ message: "translated stale error", code: "stale" });
    send({ document: { version: 1 } });
    off();
    send({ document: { version: 2 } });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("acknowledges flush and checkpoint only after asynchronous handlers finish", async () => {
    const { api, posted, send } = setup();
    let releaseFlush!: () => void;
    let releaseCheckpoint!: () => void;
    api.onFlush(
      () =>
        new Promise<void>((resolve) => {
          releaseFlush = resolve;
        }),
    );
    const registration = posted.at(-1)!;
    send({ reply: registration.call, value: null });
    api.onCheckpoint(
      () =>
        new Promise<void>((resolve) => {
          releaseCheckpoint = resolve;
        }),
    );
    send({ instance: registration.instance, hostCall: "flush", op: "document.flush", args: { reason: "save" } });
    expect(posted.some((message) => message.hostReply === "flush")).toBe(false);
    releaseFlush();
    await vi.waitFor(() => expect(posted.some((message) => message.hostReply === "flush")).toBe(true));
    send({
      instance: registration.instance,
      hostCall: "checkpoint",
      op: "document.checkpoint",
      args: { kind: "saved" },
    });
    expect(posted.some((message) => message.hostReply === "checkpoint")).toBe(false);
    releaseCheckpoint();
    await vi.waitFor(() => expect(posted.some((message) => message.hostReply === "checkpoint")).toBe(true));
  });

  it("cancels a checkpoint before a late handler can acknowledge success", async () => {
    const { api, posted, send } = setup();
    let signal!: AbortSignal;
    let finish!: () => void;
    api.onCheckpoint((event) => {
      signal = event.signal;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    send({ hostCall: "checkpoint", op: "document.checkpoint", args: { kind: "saved" } });
    send({ hostCancel: "checkpoint" });
    expect(signal.aborted).toBe(true);
    finish();
    await vi.waitFor(() =>
      expect(posted.find((message) => message.hostReply === "checkpoint")).toMatchObject({ error: "cancelled" }),
    );
  });

  it("aborts cancelled tool handlers and refuses their late successful reply", async () => {
    const { api, posted, send } = setup();
    let signal!: AbortSignal;
    let finish!: (result: string) => void;
    api.onRequest((request) => {
      signal = request.signal;
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    });
    const registration = posted.at(-1)!;
    send({ reply: registration.call, value: null });
    send({ instance: registration.instance, hostCall: "tool", op: "document.request", args: { request: "{}" } });
    send({ instance: registration.instance, hostCancel: "tool" });
    expect(signal.aborted).toBe(true);
    finish('{"ok":true}');
    await vi.waitFor(() =>
      expect(posted.find((message) => message.hostReply === "tool")).toMatchObject({ error: "cancelled" }),
    );
  });
});
