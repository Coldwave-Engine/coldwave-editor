import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, type DbCompletion } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { loadCompletion, useDatabase } from "./store";

const model = (defaultSchema: string): DbCompletion => ({ defaultSchema, tables: [], foreignKeys: [] });
const ok = (data: DbCompletion) => ({ status: "ok" as const, data });
const project = (root: string) =>
  useProject.setState({ project: { root, name: root, trusted: true, isGit: false, settings: {} } });
const deferred = () => {
  let resolve!: (result: ReturnType<typeof ok>) => void;
  const promise = new Promise<ReturnType<typeof ok>>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
beforeEach(() => {
  project("/original");
  useDatabase.setState({
    sources: [{ id: "same-id", driver: "postgres", host: "original" }],
    completion: {},
    dialog: null,
  });
});
afterEach(() => vi.restoreAllMocks());

describe("completion connection scope", () => {
  it.each(["project", "source"])("does not reuse or publish a pending model after %s changes", async (change) => {
    const old = deferred();
    const fresh = deferred();
    const api = vi.spyOn(commands, "dbCompletion").mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const pending = loadCompletion("same-id");
    expect(loadCompletion("same-id")).toBe(pending);
    if (change === "project") project("/replacement");
    else useDatabase.setState({ sources: [{ id: "same-id", driver: "postgres", host: "replacement" }] });
    const replacement = loadCompletion("same-id");
    expect(api).toHaveBeenCalledTimes(2);
    old.resolve(ok(model("private_old_schema")));
    await expect(pending).resolves.toBeNull();
    expect(useDatabase.getState().completion).toEqual({});
    expect(loadCompletion("same-id")).toBe(replacement);
    expect(api).toHaveBeenCalledTimes(2);
    fresh.resolve(ok(model("current_schema")));
    await expect(replacement).resolves.toEqual(model("current_schema"));
    expect(useDatabase.getState().completion["same-id"]).toEqual(model("current_schema"));
  });
  it("keeps background completion failures silent without opening a credential prompt", async () => {
    vi.spyOn(commands, "dbCompletion").mockResolvedValue({
      status: "error",
      error: {
        kind: "permissionDenied",
        message: "Password required",
        data: null,
      },
    });
    await expect(loadCompletion("same-id")).resolves.toBeNull();
    expect(useDatabase.getState().dialog).toBeNull();
  });
});
