import { beforeEach, describe, expect, it, vi } from "vitest";
import { IpcError } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import type { RemoteSession } from "@/platform/ipc";
import { useDatabase, withConnection } from "./store";

const permission = (message = "Password required") => new IpcError({ kind: "permissionDenied", message, data: null });
const project = (root: string) =>
  useProject.setState({ project: { root, name: root, trusted: true, isGit: false, settings: {} } });
beforeEach(() => {
  project("/original");
  useProject.setState({ opening: false });
  useRemote.setState({ session: null });
  useDatabase.setState({
    loaded: true,
    sources: [{ id: "same-id", driver: "redis", host: "original" }],
    connected: new Set(),
    dialog: null,
  });
});

describe("connection scope across asynchronous requests", () => {
  it("rejects a late permission failure without prompting for a same-ID source in a new project", async () => {
    let reject!: (error: unknown) => void;
    const pending = withConnection(
      "same-id",
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const result = expect(pending).rejects.toMatchObject({ kind: "cancelled" });
    project("/other");
    useDatabase.setState({ sources: [{ id: "same-id", driver: "redis", host: "other" }] });
    reject(permission());
    await result;
    expect(useDatabase.getState().dialog).toBeNull();
    expect(useDatabase.getState().connected.size).toBe(0);
  });
  it("does not mark a replacement project connected after an old success", async () => {
    let resolve!: (value: string) => void;
    const pending = withConnection(
      "same-id",
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    const result = expect(pending).rejects.toMatchObject({ kind: "cancelled" });
    project("/other");
    resolve("old rows");
    await result;
    expect(useDatabase.getState().connected.size).toBe(0);
  });
  it("rejects connection identity changes within the same project", async () => {
    let reject!: (error: unknown) => void;
    const pending = withConnection(
      "same-id",
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const result = expect(pending).rejects.toMatchObject({ kind: "cancelled" });
    useDatabase.setState({ sources: [{ id: "same-id", driver: "redis", host: "replacement" }] });
    reject(permission());
    await result;
    expect(useDatabase.getState().dialog).toBeNull();
  });
  it("closes and settles an outstanding credential prompt when its project changes", async () => {
    const op = vi.fn().mockRejectedValue(permission());
    const pending = withConnection("same-id", op);
    const result = expect(pending).rejects.toMatchObject({ kind: "cancelled" });
    await vi.waitFor(() => expect(useDatabase.getState().dialog?.kind).toBe("password"));
    const dialog = useDatabase.getState().dialog;
    project("/other");
    await result;
    expect(useDatabase.getState().dialog).toBeNull();
    if (dialog?.kind === "password") dialog.resolve(true);
    expect(op).toHaveBeenCalledTimes(1);
    expect(useDatabase.getState().connected.size).toBe(0);
  });
  it("still retries valid authentication in the original connection scope", async () => {
    const op = vi.fn().mockRejectedValueOnce(permission()).mockResolvedValueOnce("rows");
    const pending = withConnection("same-id", op);
    await vi.waitFor(() => expect(useDatabase.getState().dialog?.kind).toBe("password"));
    const dialog = useDatabase.getState().dialog;
    if (dialog?.kind === "password") dialog.resolve(true);
    await expect(pending).resolves.toBe("rows");
    expect(op).toHaveBeenCalledTimes(2);
    expect(useDatabase.getState().connected.has("same-id")).toBe(true);
  });
  it.each(["Redis permission denied for this read operation", "Couchbase access was denied"])(
    "does not request a new password for insufficient privileges: %s",
    async (message) => {
      await expect(withConnection("same-id", () => Promise.reject(permission(message)))).rejects.toMatchObject({
        kind: "permissionDenied",
      });
      expect(useDatabase.getState().dialog).toBeNull();
    },
  );
});

it.each(["session", "trust", "opening", "remote round trip", "source"] as const)(
  "never exposes a late result after the connection authority changes: %s",
  async (boundary) => {
    const original = { root: "/same", name: "Original", trusted: true, isGit: false, settings: {}, sessionId: "first" };
    useProject.setState({ project: original });
    let resolve!: (value: string) => void;
    const pending = withConnection(
      "same-id",
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    const result = expect(pending).rejects.toMatchObject({ kind: "cancelled" });
    if (boundary === "session") useProject.setState({ project: { ...original, sessionId: "replacement" } });
    if (boundary === "trust") useProject.setState({ project: { ...original, trusted: false } });
    if (boundary === "opening") {
      useProject.setState({ opening: true });
      useProject.setState({ opening: false });
    }
    if (boundary === "remote round trip") {
      useRemote.setState({
        session: {
          target: { kind: "ssh", config: "other" },
          root: "/same",
          host: "other",
          os: "linux",
          commands: [],
        } as RemoteSession,
      });
      useRemote.setState({ session: null });
    }
    if (boundary === "source") useDatabase.setState({ sources: [{ id: "same-id", driver: "redis", host: "changed" }] });
    resolve("old result");
    await result;
    expect(useDatabase.getState().connected.size).toBe(0);
    expect(useDatabase.getState().dialog).toBeNull();
  },
);

it("does not start a database operation while the project is opening", async () => {
  const op = vi.fn().mockResolvedValue("rows");
  useProject.setState({ opening: true });
  await expect(withConnection("same-id", op)).rejects.toMatchObject({ kind: "cancelled" });
  expect(op).not.toHaveBeenCalled();
  useProject.setState({ opening: false });
});
