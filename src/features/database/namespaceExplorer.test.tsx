import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useProject } from "@/platform/project";
import { useDatabase } from "./store";
import { namespaceChildren, useNamespaceExplorer } from "./namespaceExplorer";
import type { DbNamespace } from "@/platform/ipc";
const api = vi.hoisted(() => ({ namespaces: vi.fn(), cancel: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<object>()),
  commands: { dbNamespaces: api.namespaces, cancelRequest: api.cancel },
}));
vi.mock("./store", async (original) => ({
  ...(await original<object>()),
  withConnection: (_id: string, op: () => Promise<unknown>) => op(),
}));
const ok = (data: DbNamespace[]) => ({ status: "ok" as const, data });
function Explorer() {
  const explorer = useNamespaceExplorer();
  return (
    <>
      <button onClick={() => void explorer.load(useDatabase.getState().sources[0]!)}>Expand</button>
      <button onClick={() => explorer.cancel("source")}>Collapse</button>
      <div>{explorer.entries.source?.items?.map((item) => item.name).join(",")}</div>
    </>
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  useProject.setState({ project: { root: "/fixture", name: "Fixture", trusted: true, isGit: false, settings: {} } });
  useDatabase.setState({
    sources: [{ id: "source", driver: "couchbase", name: "Documents" }],
    treeExpanded: new Set(),
  });
  api.namespaces.mockResolvedValue(ok([{ name: "orders", path: ["shop", "sales", "orders"], kind: "collection" }]));
});
describe("lazy namespace explorer", () => {
  it("groups only returned namespace paths without fabricating logical databases", () => {
    const items = [
      { name: "orders", path: ["shop", "sales", "orders"], kind: "collection" },
      { name: "orders", path: ["shop", "archive", "orders"], kind: "collection" },
    ];
    expect(namespaceChildren("source", items).map((n) => n.kind === "namespace" && n.name)).toEqual(["shop"]);
    expect(namespaceChildren("source", items, ["shop"]).map((n) => n.kind === "namespace" && n.name)).toEqual([
      "archive",
      "sales",
    ]);
    const leaf = namespaceChildren("source", items, ["shop", "sales"])[0]!;
    expect(leaf.kind === "namespace" && leaf.namespace?.path).toEqual(["shop", "sales", "orders"]);
    expect(namespaceChildren("redis", [{ name: "Database 7", path: ["7"], kind: "database" }])).toHaveLength(1);
  });
  it("does not connect on mount and loads metadata only after expansion", async () => {
    render(<Explorer />);
    expect(api.namespaces).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Expand"));
    await screen.findByText("orders");
    expect(api.namespaces).toHaveBeenCalledTimes(1);
  });
  it("cancels collapsed and project-stale discovery without exposing old namespaces", async () => {
    let resolve!: (result: ReturnType<typeof ok>) => void;
    api.namespaces.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(<Explorer />);
    fireEvent.click(screen.getByText("Expand"));
    const request = api.namespaces.mock.calls[0]![0];
    fireEvent.click(screen.getByText("Collapse"));
    expect(api.cancel).toHaveBeenCalledWith(request);
    await act(async () => resolve(ok([{ name: "cancelled", path: ["private"], kind: "database" }])));
    expect(screen.queryByText("cancelled")).toBeNull();
    api.namespaces.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    fireEvent.click(screen.getByText("Expand"));
    act(() =>
      useProject.setState({ project: { root: "/other", name: "Other", trusted: true, isGit: false, settings: {} } }),
    );
    await waitFor(() => expect(api.cancel).toHaveBeenCalledTimes(2));
    await act(async () => resolve(ok([{ name: "private", path: ["private"], kind: "database" }])));
    expect(screen.queryByText("private")).toBeNull();
  });
});
