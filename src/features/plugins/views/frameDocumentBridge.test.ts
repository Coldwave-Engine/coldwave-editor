import { describe, expect, it, vi } from "vitest";
import { BoundDocument } from "./boundDocument";
import { frameDocumentBridge } from "./frameDocumentBridge";
import { minimalChange, validChanges } from "./WebView";
import { dispatchDocumentRequest } from "./documentRequests";
function setup() {
  let text = "{}",
    saved = "{}";
  const posts: Record<string, unknown>[] = [];
  const document = new BoundDocument({
    read: () => ({ text, name: "a.atelier.json", readOnly: false, dirty: text !== saved }),
    bytes: async () => new Uint8Array(),
    edit: (changes) => {
      for (const c of [...changes].reverse()) text = text.slice(0, c.from) + c.insert + text.slice(c.to);
      document.changed();
    },
    synced: async () => {},
    save: async () => {
      saved = text;
    },
    history: () => false,
    changed: () => {},
  });
  const bridge = frameDocumentBridge(
    document,
    "test.draw",
    "drawing",
    (message) => posts.push(message as Record<string, unknown>),
    validChanges,
    minimalChange,
  );
  return { bridge, posts, document, saved: () => saved };
}
describe("packaged frame document bridge", () => {
  it("distinguishes a document-less view from a closed document bridge", async () => {
    const bridge = frameDocumentBridge(null, "test.draw", "home", () => {}, validChanges, minimalChange);
    await expect(bridge.run("document.get", {}, "home")).rejects.toMatchObject({ code: "no-document" });
    bridge.dispose();
    await expect(bridge.run("document.get", {}, "home")).rejects.toMatchObject({ code: "closed" });
  });
  it("replays replacements at the original base and exposes separate live frame targets", async () => {
    const { bridge, posts } = setup();
    const [initial] = await bridge.run("document.get", {}, "instance-a");
    const state = initial as { generation: string; version: number; target: string };
    const args = { generation: state.generation, version: state.version, transactionId: "once", text: '{"value":1}' };
    const first = await bridge.run("document.replace", args, "instance-a");
    expect(await bridge.run("document.replace", args, "instance-a")).toEqual(first);
    expect(posts.filter((p) => p.document)).toHaveLength(1);
    const [next] = await bridge.run("document.get", {}, "instance-b");
    expect((next as { target: string }).target).not.toBe(state.target);
    await expect(bridge.run("document.replace", args, "instance-a")).rejects.toMatchObject({ code: "stale" });
    bridge.dispose();
  });
  it("replays a shrinking raw edit before checking offsets against the current text", async () => {
    const { bridge, document, posts } = setup();
    const [snapshot] = await bridge.run("document.get", {}, "a");
    const base = snapshot as { generation: string; version: number };
    const args = { ...base, transactionId: "delete-once", edits: [{ from: 0, to: 2, insert: "" }] };
    const first = await bridge.run("document.edit", args, "a");
    expect(document.read().text).toBe("");
    expect(await bridge.run("document.edit", args, "a")).toEqual(first);
    expect(posts.filter((p) => p.document)).toHaveLength(1);
    await expect(
      bridge.run("document.edit", { ...args, ...document.read(), transactionId: "invalid" }, "a"),
    ).rejects.toMatchObject({ code: "invalid-edit" });
    bridge.dispose();
  });
  it("rejects retired connections and ignores an old frame's disconnect", async () => {
    const { bridge, document } = setup();
    await bridge.run("document.get", {}, "a");
    await bridge.run("document.get", {}, "b");
    await expect(bridge.run("document.get", {}, "a")).rejects.toMatchObject({ code: "stale" });
    await bridge.run("document.pending", { pending: true }, "b");
    bridge.disconnect("a");
    expect(bridge.currentInstance()).toBe("b");
    expect(document.read().recoveryRequired).toBe(false);
    bridge.disconnect("b");
    expect(bridge.currentInstance()).toBeNull();
    expect(document.read().recoveryRequired).toBe(true);
    await expect(bridge.run("document.get", {}, "b")).rejects.toMatchObject({ code: "stale" });
    await bridge.run("document.get", {}, "c");
    bridge.reset();
    await expect(bridge.run("document.get", {}, "c")).rejects.toMatchObject({ code: "stale" });
    bridge.dispose();
  });
  it("requires a reload when the bounded retired-instance set is exhausted", async () => {
    const { bridge } = setup();
    for (let i = 0; i <= 1024; i++) await bridge.run("document.get", {}, `frame-${i}`);
    await expect(bridge.run("document.get", {}, "another-frame")).rejects.toMatchObject({ code: "frame-limit" });
    bridge.dispose();
  });
  it("retries the same frame registration after a document barrier releases", async () => {
    const { bridge, document } = setup();
    await document.prepareClose();
    await expect(bridge.run("document.get", {}, "joining")).rejects.toMatchObject({ code: "busy" });
    expect(bridge.currentInstance()).toBeNull();
    await expect(bridge.run("document.get", {}, "joining")).rejects.toMatchObject({ code: "busy" });
    document.cancelClose();
    const [snapshot] = await bridge.run("document.get", {}, "joining");
    expect(snapshot).toMatchObject({ frameId: expect.any(String), target: expect.any(String) });
    expect(bridge.currentInstance()).toBe("joining");
    bridge.dispose();
  });
  it("queues initial frame admission behind a layout hold and its already queued save", async () => {
    const { bridge, document } = setup();
    const release = await document.prepareLayout();
    const saving = document.save();
    const register = vi.spyOn(document, "registerFrame");
    const joining = bridge.run("document.get", {}, "replacement");
    await Promise.resolve();
    expect(register).not.toHaveBeenCalled();
    release();
    await saving;
    const [snapshot] = await joining;
    expect(snapshot).toMatchObject({ text: "{}", recoveryRequired: false, target: expect.any(String) });
    expect(register).toHaveBeenCalledOnce();
    bridge.dispose();
  });
  it.each(["reset", "dispose", "disconnect", "replace"] as const)(
    "invalidates a queued frame connection on %s",
    async (operation) => {
      const { bridge, document } = setup();
      const release = await document.prepareLayout();
      const register = vi.spyOn(document, "registerFrame");
      const joining = bridge.run("document.get", {}, "obsolete").catch((error: unknown) => error);
      if (operation === "reset") bridge.reset();
      else if (operation === "dispose") bridge.dispose();
      else if (operation === "disconnect") bridge.disconnect("obsolete");
      const replacement = operation === "replace" ? bridge.run("document.get", {}, "replacement") : null;
      release();
      expect(await joining).toMatchObject({ code: "closed" });
      if (replacement) {
        expect((await replacement)[0]).toMatchObject({ target: expect.any(String) });
        expect(register).toHaveBeenCalledOnce();
      } else expect(register).not.toHaveBeenCalled();
      if (operation !== "dispose")
        await expect(bridge.run("document.get", {}, "obsolete")).rejects.toMatchObject({ code: "stale" });
      bridge.dispose();
    },
  );
  it("disposes an allocated connection if the view resets before admission completes", async () => {
    const { bridge, document } = setup();
    const lease = document.registerFrame();
    vi.spyOn(document, "registerFrameWhenReady").mockResolvedValueOnce(lease);
    const joining = bridge.run("document.get", {}, "obsolete");
    bridge.reset();
    await expect(joining).rejects.toMatchObject({ code: "stale" });
    expect(() => lease.read()).toThrow("no longer connected");
    expect(document.read().recoveryRequired).toBe(false);
    bridge.dispose();
  });
  it("waits for frame drain and checkpoint acknowledgement before save completes", async () => {
    const { bridge, posts, saved } = setup();
    const [snapshot] = await bridge.run("document.get", {}, "a");
    const s = snapshot as { generation: string; version: number };
    await bridge.run("document.lifecycle", { enabled: true }, "a");
    await bridge.run("document.pending", { pending: true }, "a");
    let complete = false;
    const saving = bridge.run("document.save", {}, "a").then(() => {
      complete = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    const flush = posts.find((p) => p.op === "document.flush")!;
    expect(flush).toBeDefined();
    expect(complete).toBe(false);
    await bridge.run(
      "document.replace",
      { generation: s.generation, version: s.version, transactionId: "drained", text: '{"saved":true}' },
      "a",
    );
    await bridge.run("document.pending", { pending: false }, "a");
    bridge.receive({ instance: "a", hostReply: flush.hostCall, value: null });
    for (let i = 0; i < 12 && !posts.some((p) => p.op === "document.checkpoint"); i++) await Promise.resolve();
    const checkpoint = posts.find((p) => p.op === "document.checkpoint")!;
    expect(checkpoint).toBeDefined();
    expect(saved()).toBe('{"saved":true}');
    expect(complete).toBe(false);
    bridge.receive({ instance: "a", hostReply: checkpoint.hostCall, value: null });
    await saving;
    expect(complete).toBe(true);
    bridge.dispose();
  });
  it("cancels the iframe callback at the document deadline before resuming", async () => {
    vi.useFakeTimers();
    const { bridge, posts } = setup();
    try {
      await bridge.run("document.get", {}, "a");
      await bridge.run("document.lifecycle", { enabled: true }, "a");
      const saving = bridge.run("document.save", {}, "a");
      const rejected = expect(saving).rejects.toMatchObject({ code: "drain-timeout" });
      await vi.advanceTimersByTimeAsync(10_000);
      await rejected;
      const flush = posts.find((p) => p.op === "document.flush")!;
      const cancel = posts.findIndex((p) => p.hostCancel === flush.hostCall);
      const resume = posts.findIndex((p) => p.documentResume);
      expect(cancel).toBeGreaterThan(-1);
      expect(resume).toBeGreaterThan(cancel);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      bridge.dispose();
      vi.useRealTimers();
    }
  });
  it("routes tools only after registration and ignores a replaced frame's reply", async () => {
    const { bridge, posts } = setup();
    const [snapshot] = await bridge.run("document.get", {}, "a");
    const target = (snapshot as { target: string }).target;
    await bridge.run("document.requests", { enabled: true }, "a");
    const response = dispatchDocumentRequest("test.draw", "drawing", target, "tool", '{"method":"scene_read"}');
    const call = posts.find((p) => p.op === "document.request")!;
    bridge.receive({ instance: "wrong", hostReply: call.hostCall, value: '{"wrong":true}' });
    bridge.receive({ instance: "a", hostReply: call.hostCall, value: '{"ok":true}' });
    await expect(response).resolves.toBe('{"ok":true}');
    bridge.dispose();
    await expect(dispatchDocumentRequest("test.draw", "drawing", target, "closed", "{}")).rejects.toThrow(
      "unavailable",
    );
  });
});
