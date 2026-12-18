import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { provideEditorService } from "@/workbench/contributions";
import { useProject } from "@/platform/project";
import { useDatabase } from "./store";
import { DatabaseView } from "./DatabaseView";
const api = vi.hoisted(() => ({ namespaces: vi.fn(), cancel: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<object>()),
  commands: { dbNamespaces: api.namespaces, cancelRequest: api.cancel },
}));
vi.mock("./store", async (original) => ({
  ...(await original<object>()),
  withConnection: (_id: string, op: () => Promise<unknown>) => op(),
}));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 24,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 24, key: index })),
    scrollToIndex: () => {},
    measure: () => {},
  }),
}));
const openInput = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  useProject.setState({ project: { root: "/fixture", name: "Fixture", trusted: true, isGit: false, settings: {} } });
  useDatabase.setState({
    loaded: true,
    sources: [{ id: "cb", name: "Documents", driver: "couchbase" }],
    treeExpanded: new Set(),
    connected: new Set(),
    treeFilter: "",
  });
  api.namespaces.mockResolvedValue({
    status: "ok",
    data: [{ name: "orders", path: ["shop", "sales", "orders"], kind: "collection" }],
  });
  provideEditorService({
    openInput,
    openFile: vi.fn(),
    activePath: () => null,
    activeCursor: () => null,
    saveAll: vi.fn(),
  });
});
it("lazily expands bucket and scope metadata then opens the exact collection without fetching records", async () => {
  render(<DatabaseView compact />);
  expect(api.namespaces).not.toHaveBeenCalled();
  const expand = (name: RegExp) =>
    fireEvent.mouseDown(screen.getByRole("treeitem", { name }).querySelector("[data-tree-toggle]")!, { button: 0 });
  expand(/Documents/);
  await screen.findByRole("treeitem", { name: /shop/ });
  expand(/shop/);
  expand(/sales/);
  fireEvent.doubleClick(screen.getByRole("treeitem", { name: /orders/ }));
  await waitFor(() =>
    expect(openInput).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          sourceId: "cb",
          root: "/fixture",
          scope: '[null,"/fixture"]',
          namespace: { name: "orders", path: ["shop", "sales", "orders"], kind: "collection" },
        },
      }),
      { focus: true },
    ),
  );
  expect(api.namespaces).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("treeitem", { name: /orders/ })).toBeVisible();
});

it("filters loaded namespaces without refetching and retains their source, bucket and scope", async () => {
  useDatabase.setState({ sources: [{ id: "cb", name: "Documents", driver: "couchbase", color: "blue" }] });
  api.namespaces.mockResolvedValue({
    status: "ok",
    data: [
      { name: "orders", path: ["shop", "sales", "orders"], kind: "collection" },
      { name: "refunds", path: ["shop", "sales", "refunds"], kind: "collection" },
      { name: "tickets", path: ["support", "active", "tickets"], kind: "collection" },
    ],
  });
  render(<DatabaseView compact />);
  const expand = (name: RegExp) =>
    fireEvent.mouseDown(screen.getByRole("treeitem", { name }).querySelector("[data-tree-toggle]")!, { button: 0 });
  expand(/Documents/);
  await screen.findByRole("treeitem", { name: /shop/ });
  expand(/shop/);
  expand(/sales/);
  expect(screen.getByRole("treeitem", { name: /refunds/ })).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "Filter objects" }), { target: { value: "ORDERS" } });
  for (const name of [/Documents/, /shop/, /sales/, /orders/]) {
    const row = screen.getByRole("treeitem", { name });
    expect(row).toBeVisible();
    expect(row.style.getPropertyValue("--row-tint")).toBe("var(--db-color-blue)");
  }
  expect(screen.queryByRole("treeitem", { name: /refunds/ })).toBeNull();
  expect(screen.queryByRole("treeitem", { name: /support/ })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Filter objects" }), { target: { value: "" } });
  expect(screen.getByRole("treeitem", { name: /refunds/ })).toBeVisible();
  expect(screen.getByRole("treeitem", { name: /support/ })).toBeVisible();
  expect(api.namespaces).toHaveBeenCalledTimes(1);
});

it("retains full-row source tint and upstream keyboard search outside the compact filter", () => {
  useDatabase.setState({
    sources: [{ id: "pg", name: "Postgres", driver: "postgres", color: "blue" }],
    treeFilter: "unrelated compact query",
  });
  render(<DatabaseView />);
  const row = screen.getByRole("treeitem", { name: /Postgres/ });
  expect(row.style.getPropertyValue("--row-tint")).toBe("var(--db-color-blue)");
  const tree = screen.getByRole("tree", { name: "Data sources" });
  fireEvent.focus(tree);
  fireEvent.keyDown(tree, { key: "p" });
  expect(screen.getByRole("button", { name: "Show Only Matches" })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("p");
});

it("navigates, expands, and collapses data sources and namespaces with ArrowDown/Up/Right/Left", async () => {
  useDatabase.setState({
    sources: [
      { id: "cb", name: "Documents", driver: "couchbase" },
      { id: "pg", name: "Warehouse", driver: "postgres" },
    ],
  });
  render(<DatabaseView compact />);
  const tree = screen.getByRole("tree", { name: "Data sources" });
  fireEvent.focus(tree);

  // Move to first source and expand with ArrowRight
  fireEvent.keyDown(tree, { key: "Home" });
  expect(screen.getByRole("treeitem", { name: /Documents/ })).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tree, { key: "ArrowRight" });
  await screen.findByRole("treeitem", { name: /shop/ });

  // ArrowDown moves into expanded child ("shop"), ArrowRight expands bucket into "sales"
  fireEvent.keyDown(tree, { key: "ArrowDown" });
  expect(screen.getByRole("treeitem", { name: /shop/ })).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tree, { key: "ArrowRight" });
  await screen.findByRole("treeitem", { name: /sales/ });

  // ArrowLeft collapses "shop", second ArrowLeft jumps back to parent "Documents", ArrowDown reaches "Warehouse"
  fireEvent.keyDown(tree, { key: "ArrowLeft" });
  expect(screen.queryByRole("treeitem", { name: /sales/ })).toBeNull();
  fireEvent.keyDown(tree, { key: "ArrowLeft" });
  expect(screen.getByRole("treeitem", { name: /Documents/ })).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tree, { key: "ArrowLeft" });
  expect(screen.queryByRole("treeitem", { name: /shop/ })).toBeNull();
  fireEvent.keyDown(tree, { key: "ArrowDown" });
  expect(screen.getByRole("treeitem", { name: /Warehouse/ })).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tree, { key: "ArrowUp" });
  expect(screen.getByRole("treeitem", { name: /Documents/ })).toHaveAttribute("aria-selected", "true");
});
