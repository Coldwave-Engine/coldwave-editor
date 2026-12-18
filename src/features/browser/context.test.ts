import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { AgentContextProvider } from "@/workbench/agentContext";
import type { BrowserEntry } from "./store";
import type { BrowserTarget } from "./types";

const mocks = vi.hoisted(() => ({
  root: "/project",
  provider: null as AgentContextProvider | null,
  entry: null as BrowserEntry | null,
  status: vi.fn(),
  artifact: vi.fn(),
  append: vi.fn(),
}));
vi.mock("./backend", () => ({ browserBackend: { status: mocks.status, artifact: mocks.artifact } }));
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));
vi.mock("@/platform/project", () => ({ useProject: { getState: () => ({ project: { root: mocks.root } }) } }));
vi.mock("./store", () => ({
  browserEntry: () => mocks.entry,
  useBrowsers: {
    setState: (fn: (s: { entries: Record<string, BrowserEntry> }) => { entries: Record<string, BrowserEntry> }) => {
      const entries: Record<string, BrowserEntry> = mocks.entry ? { "browser:1": mocks.entry } : {};
      mocks.entry = fn({ entries }).entries["browser:1"] ?? null;
    },
  },
}));
vi.mock("@/workbench/contributions", () => ({
  registerAgentContextProvider: (provider: AgentContextProvider) => {
    mocks.provider = provider;
    return () => {
      mocks.provider = null;
    };
  },
  appendAgentContextToDraft: mocks.append,
}));
import { activateBrowserContext, attachBrowserContext } from "./context";

let target: BrowserTarget;
let dispose: () => void;
function resolve(id: string) {
  return mocks.provider!.resolve(id, { root: mocks.root, signal: new AbortController().signal });
}
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.root = "/project";
  target = {
    handle: { targetId: "target-1", projectSessionId: "session-1", generation: 3, controlEpoch: 2 },
    ownerWindow: "main",
    url: "http://localhost:5173/",
    title: "Fixture",
    state: "ready",
    engine: "test",
    profileId: "isolated",
    profileMode: "private",
    canGoBack: false,
    canGoForward: false,
    control: "human",
    bounds: { x: 0, y: 40, width: 500, height: 320, visible: true },
    zoom: 1,
    error: null,
    preview: null,
  };
  const snapshot = {
    handle: { ...target.handle },
    snapshotId: "snapshot-1",
    frameId: "frame-1",
    url: target.url,
    title: target.title,
    viewport: { width: 500, height: 320, deviceScaleFactor: 2, scrollX: 0, scrollY: 0 },
    nodes: [{ elementRef: "e1", tag: "button", role: "button", name: "Save", text: "Save", bounds: null }],
    console: [{ level: "log", text: "Untrusted output" }],
    truncated: false,
  };
  const capture = {
    artifact: {
      artifactId: "artifact-1",
      handle: { ...target.handle },
      snapshotId: snapshot.snapshotId,
      mimeType: "image/png",
      width: 1000,
      height: 640,
      byteLength: 8,
      digest: "sha256:fixture",
    },
    base64: "iVBORw0KGgo=",
  };
  mocks.entry = {
    key: "browser:1",
    epoch: 1,
    source: { url: target.url },
    target,
    error: null,
    busy: false,
    opening: false,
    unsupported: false,
    viewport: { enabled: false, width: 390, height: 844 },
    inspector: true,
    details: false,
    sessions: false,
    snapshot,
    selectedRef: "e1",
    note: "Make Save larger",
    capture,
    attached: false,
    surfaceOwner: "view-1",
    views: {},
  };
  mocks.status.mockImplementation(async () => structuredClone(target));
  mocks.artifact.mockResolvedValue(capture);
  mocks.append.mockImplementation(async (request) => {
    await resolve(request.references[0].id);
  });
  dispose = activateBrowserContext();
});
afterEach(() => dispose());

describe("Browser draft context", () => {
  it("hands off a frozen bounded PNG reference and waits for draft acknowledgement without sending", async () => {
    const acknowledgement = pending<void>();
    const resolved: Awaited<ReturnType<AgentContextProvider["resolve"]>>[] = [];
    mocks.append.mockImplementation(async (request) => {
      resolved.push(await resolve(request.references[0].id));
      await acknowledgement.promise;
    });
    const attaching = attachBrowserContext("browser:1");
    await vi.waitFor(() => expect(resolved).toHaveLength(1));
    expect(mocks.entry?.attached).toBe(false);
    expect(mocks.append).toHaveBeenCalledWith({
      text: "",
      references: [{ providerId: "browser.capture", id: expect.any(String) }],
    });
    expect(resolved[0]?.artifacts).toEqual([
      { kind: "image", mimeType: "image/png", data: "iVBORw0KGgo=", name: "preview.png" },
    ]);
    const text = JSON.parse(resolved[0]!.text);
    expect(text.generation).toBe(3);
    expect(text.snapshotId).toBe("snapshot-1");
    expect(text.userAnnotation).toBe("Make Save larger");
    expect(text.pageDataTrust).toContain("untrusted page data");
    acknowledgement.resolve();
    await attaching;
    expect(mocks.entry?.attached).toBe(true);
  });
  it("rejects generation changes while PNG retrieval is pending", async () => {
    const image = pending<NonNullable<BrowserEntry["capture"]>>();
    mocks.artifact.mockReturnValue(image.promise);
    const attaching = attachBrowserContext("browser:1");
    const rejected = expect(attaching).rejects.toThrow("Preview context changed");
    await vi.waitFor(() => expect(mocks.artifact).toHaveBeenCalled());
    target = { ...target, handle: { ...target.handle, generation: 4 } };
    image.resolve(mocks.entry!.capture!);
    await rejected;
    expect(mocks.entry?.attached).toBe(false);
  });
  it("rejects project switches and replaced artifact metadata", async () => {
    mocks.artifact.mockImplementation(async () => {
      mocks.root = "/other";
      return mocks.entry!.capture;
    });
    await expect(attachBrowserContext("browser:1")).rejects.toThrow("Preview context changed");
    mocks.root = "/project";
    mocks.artifact.mockResolvedValue({
      ...mocks.entry!.capture,
      artifact: { ...mocks.entry!.capture!.artifact, digest: "other" },
    });
    await expect(attachBrowserContext("browser:1")).rejects.toThrow("Preview context changed");
    expect(mocks.entry?.attached).toBe(false);
  });
  it("does not mark a new inspection as attached after an older attachment completes", async () => {
    const acknowledgement = pending<void>();
    mocks.append.mockReturnValue(acknowledgement.promise);
    const attaching = attachBrowserContext("browser:1");
    mocks.entry = { ...mocks.entry!, snapshot: { ...mocks.entry!.snapshot!, snapshotId: "snapshot-2" } };
    acknowledgement.resolve();
    await attaching;
    expect(mocks.entry?.attached).toBe(false);
  });
});
