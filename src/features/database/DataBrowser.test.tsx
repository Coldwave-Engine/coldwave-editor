import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataBrowser } from "./DataBrowser";
import type { DbBrowsePage, DbDriverCapabilities, DbItemDetail } from "@/platform/ipc";

const api = vi.hoisted(() => ({ namespaces: vi.fn(), browse: vi.fn(), read: vi.fn(), cancel: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<object>()),
  commands: { dbNamespaces: api.namespaces, dbBrowse: api.browse, dbReadItem: api.read, cancelRequest: api.cancel },
}));
vi.mock("./store", () => ({ withConnection: (_id: string, op: () => Promise<unknown>) => op() }));
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const page = (name: string, nextCursor: string | null = null): DbBrowsePage => ({
  items: [{ id: `opaque:${name}`, name, kind: "string" }],
  nextCursor,
  mayRepeat: true,
});
const value = (text: string, nextCursor: string | null = null): DbItemDetail => ({
  id: "opaque:key",
  name: "key",
  kind: "string",
  ttlMs: null,
  size: 100,
  value: { text, encoding: "utf8", truncated: false },
  nextCursor,
});
const capabilities: DbDriverCapabilities = {
  queryLanguage: null,
  keyBrowser: true,
  documentBrowser: false,
  tableBrowser: false,
  transactions: false,
  rowEditing: false,
  explain: false,
};
const mount = () =>
  render(<DataBrowser source={{ id: "redis-a", driver: "redis", name: "Cache" }} capabilities={capabilities} />);
const browse = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Connect and Browse" }));
  await screen.findByRole("button", { name: "key" });
};

beforeEach(() => {
  vi.resetAllMocks();
  api.namespaces.mockResolvedValue(ok([{ name: "0", path: ["0"], kind: "database" }]));
  api.browse.mockResolvedValue(ok(page("key")));
  api.read.mockResolvedValue(ok(value("literal value")));
  api.cancel.mockResolvedValue(ok(null));
});

describe("read-only key and document browser", () => {
  it.each([
    "Redis page cursor expired or belongs to another view; restart browsing",
    "Couchbase page cursor belongs to a different connection, collection or filter",
  ])("restarts an invalid list cursor without discarding the cached page: %s", async (message) => {
    api.browse
      .mockResolvedValueOnce(ok(page("key", "page-2")))
      .mockResolvedValueOnce(ok(page("cached", "page-3")))
      .mockResolvedValueOnce({ status: "error", error: { kind: "invalidInput", message, data: null } })
      .mockResolvedValueOnce(ok(page("restarted")));
    mount();
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "Next data page" }));
    await screen.findByRole("button", { name: "cached" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "cached" })).toBeVisible();
    expect(api.browse).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("button", { name: "Next data page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "restarted" });
    expect(api.browse.mock.calls[3]!.slice(1)).toEqual(["redis-a", ["0"], null, 50, ""]);
    expect(screen.getByRole("button", { name: "Previous data page" })).toBeDisabled();
  });
  it("restarts an expired value cursor only after explicit Retry", async () => {
    api.read
      .mockResolvedValueOnce(ok(value("first value", "page-2")))
      .mockResolvedValueOnce(ok(value("cached value", "expired")))
      .mockResolvedValueOnce({
        status: "error",
        error: {
          kind: "invalidInput",
          message: "Redis page cursor expired or belongs to another view; restart browsing",
          data: null,
        },
      })
      .mockResolvedValueOnce(ok(value("fresh value")));
    mount();
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "key" }));
    await waitFor(() => expect(screen.getByLabelText("Item value")).toHaveTextContent("first value"));
    fireEvent.click(screen.getByRole("button", { name: "Next value page" }));
    await waitFor(() => expect(screen.getByLabelText("Item value")).toHaveTextContent("cached value"));
    fireEvent.click(screen.getByRole("button", { name: "Next value page" }));
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Item value")).toHaveTextContent("cached value");
    expect(api.read).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("button", { name: "Next value page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByLabelText("Item value")).toHaveTextContent("fresh value"));
    expect(api.read.mock.calls[3]!.slice(1)).toEqual(["redis-a", ["0"], "opaque:key", null, 50]);
  });
  it("retains the current cursor when retrying a transient refresh failure", async () => {
    api.browse
      .mockResolvedValueOnce(ok(page("key", "page-2")))
      .mockResolvedValueOnce(ok(page("cached")))
      .mockRejectedValueOnce(new Error("temporarily unavailable"))
      .mockResolvedValueOnce(ok(page("retried")));
    mount();
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "Next data page" }));
    await screen.findByRole("button", { name: "cached" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "retried" });
    expect(api.browse.mock.calls[3]!.slice(1)).toEqual(["redis-a", ["0"], "page-2", 50, ""]);
    expect(screen.getByRole("button", { name: "Previous data page" })).toBeEnabled();
  });
  it("retries a newly selected item from its first value page after a failed read", async () => {
    api.browse.mockResolvedValueOnce(
      ok({
        items: [
          { id: "first", name: "first", kind: "list" },
          { id: "second", name: "second", kind: "list" },
        ],
        nextCursor: null,
        mayRepeat: false,
      }),
    );
    api.read
      .mockResolvedValueOnce(ok(value("first page", "first-item-page-2")))
      .mockResolvedValueOnce(ok(value("second page")))
      .mockRejectedValueOnce(new Error("temporary read failure"))
      .mockResolvedValueOnce(ok(value("new item first page")));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Connect and Browse" }));
    fireEvent.click(await screen.findByRole("button", { name: "first" }));
    await waitFor(() => expect(screen.getByLabelText("Item value")).toHaveTextContent("first page"));
    fireEvent.click(screen.getByRole("button", { name: "Next value page" }));
    await waitFor(() => expect(screen.getByLabelText("Item value")).toHaveTextContent("second page"));
    fireEvent.click(screen.getByRole("button", { name: "second" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.read).toHaveBeenCalledTimes(4));
    expect(api.read.mock.calls[3]!.slice(1)).toEqual(["redis-a", ["0"], "second", null, 50]);
    expect(screen.getByRole("button", { name: "Previous value page" })).toBeDisabled();
  });
  it("uses a bounded requested page size and resets continuation without fetching other pages", async () => {
    api.browse.mockResolvedValue(ok(page("key", "next")));
    mount();
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "Next data page" }));
    await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Items per page" }));
    fireEvent.click(screen.getByRole("option", { name: "100" }));
    await waitFor(() => expect(api.browse.mock.calls[2]!.slice(1)).toEqual(["redis-a", ["0"], null, 100, ""]));
    expect(api.browse).toHaveBeenCalledTimes(3);
    expect(api.read).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Previous data page" })).toBeDisabled();
  });
  it("opens the requested namespace explicitly without querying when mounted", async () => {
    const target = { name: "orders", path: ["shop", "sales", "orders"], kind: "collection" };
    api.namespaces.mockResolvedValue(ok([target]));
    render(
      <DataBrowser
        source={{ id: "cb", driver: "couchbase" }}
        capabilities={{ ...capabilities, keyBrowser: false, documentBrowser: true }}
        initialNamespace={target}
      />,
    );
    expect(api.namespaces).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Data namespace" })).toHaveTextContent("shop / sales / orders");
    fireEvent.click(screen.getByRole("button", { name: "Connect and Browse" }));
    await waitFor(() => expect(api.browse.mock.calls[0]!.slice(1)).toEqual(["cb", target.path, null, 50, ""]));
  });
  it("ignores a cancelled large value when a later row is selected", async () => {
    api.browse.mockResolvedValueOnce(
      ok({
        items: [
          { id: "old", name: "old", kind: "string" },
          { id: "new", name: "new", kind: "string" },
        ],
        nextCursor: null,
        mayRepeat: false,
      }),
    );
    let resolve!: (result: ReturnType<typeof ok<DbItemDetail>>) => void;
    api.read
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      )
      .mockResolvedValueOnce(ok(value("current value")));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Connect and Browse" }));
    fireEvent.click(await screen.findByRole("button", { name: "old" }));
    const request = api.read.mock.calls[0]![0];
    fireEvent.click(screen.getByRole("button", { name: "new" }));
    await waitFor(() => expect(screen.getByLabelText("Item value")).toHaveTextContent("current value"));
    expect(api.cancel).toHaveBeenCalledWith(request);
    await act(async () => resolve(ok(value('{"stale":"' + "x".repeat(60_000) + '"}'))));
    expect(screen.getByLabelText("Item value")).toHaveTextContent("current value");
    expect(screen.queryByText(/stale/)).toBeNull();
  });
  it("does not connect or query before an explicit request", () => {
    mount();
    expect(api.namespaces).not.toHaveBeenCalled();
    expect(api.browse).not.toHaveBeenCalled();
    expect(api.read).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });
  it("continues through an empty non-final page using the opaque cursor", async () => {
    api.browse
      .mockResolvedValueOnce(ok({ items: [], nextCursor: "cursor:not-a-number", mayRepeat: true }))
      .mockResolvedValueOnce(ok(page("next-key")));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Connect and Browse" }));
    await screen.findByText("No matches on this page. Continue scanning.");
    fireEvent.click(screen.getByRole("button", { name: "Next data page" }));
    await screen.findByRole("button", { name: "next-key" });
    expect(api.browse.mock.calls[1]!.slice(1)).toEqual(["redis-a", ["0"], "cursor:not-a-number", 50, ""]);
    fireEvent.click(screen.getByRole("button", { name: "Previous data page" }));
    await waitFor(() => expect(api.browse.mock.calls[2]!.slice(1)).toEqual(["redis-a", ["0"], null, 50, ""]));
  });
  it("applies prefix filters explicitly and resets cursor paging", async () => {
    api.browse.mockResolvedValue(ok(page("key", "opaque-next")));
    mount();
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "Next data page" }));
    await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByRole("textbox", { name: "Key prefix" }), { target: { value: "  cart:  " } });
    expect(api.browse).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(api.browse.mock.calls[2]!.slice(1)).toEqual(["redis-a", ["0"], null, 50, "  cart:  "]));
    expect(screen.getByRole("button", { name: "Previous data page" })).toBeDisabled();
  });
  it("retains rows while refreshing and after a recoverable failure", async () => {
    mount();
    await browse();
    let resolve!: (result: ReturnType<typeof ok<DbBrowsePage>>) => void;
    api.browse.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    expect(screen.getByRole("button", { name: "key" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Keys" })).toHaveAttribute("aria-busy", "true");
    await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(2));
    await act(async () => resolve(ok(page("refreshed"))));
    api.browse.mockRejectedValueOnce(new Error("temporarily unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "refreshed" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "key" });
  });
  it("ignores a late cancelled response after a newer browse completes", async () => {
    mount();
    await browse();
    let resolve!: (result: ReturnType<typeof ok<DbBrowsePage>>) => void;
    api.browse.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(2));
    const request = api.browse.mock.calls[1]![0];
    fireEvent.click(screen.getByRole("button", { name: "Cancel data request" }));
    expect(api.cancel).toHaveBeenCalledWith(request);
    api.browse.mockResolvedValueOnce(ok(page("current")));
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await screen.findByRole("button", { name: "current" });
    await act(async () => resolve(ok(page("stale"))));
    expect(screen.queryByRole("button", { name: "stale" })).toBeNull();
  });
  it("keeps item IDs opaque, previews text safely, and pages values independently", async () => {
    api.read
      .mockResolvedValueOnce(ok(value("<script>do not execute</script>", "value-cursor")))
      .mockResolvedValueOnce(ok(value("second part")));
    mount();
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "key" }));
    expect(await screen.findByLabelText("Item value")).toHaveTextContent("<script>do not execute</script>");
    expect(screen.getByLabelText("Item value").querySelector("script")).toBeNull();
    expect(api.read.mock.calls[0]!.slice(1)).toEqual(["redis-a", ["0"], "opaque:key", null, 50]);
    fireEvent.click(screen.getByRole("button", { name: "Next value page" }));
    await waitFor(() => expect(screen.getByLabelText("Item value")).toHaveTextContent("second part"));
    expect(api.read.mock.calls[1]!.slice(1)).toEqual(["redis-a", ["0"], "opaque:key", "value-cursor", 50]);
    expect(api.browse).toHaveBeenCalledTimes(1);
  });
  it("keeps the selected value visible while refreshing its source and value", async () => {
    mount();
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "key" }));
    await screen.findByText("literal value");
    let resolve!: (value: ReturnType<typeof ok<DbItemDetail>>) => void;
    api.read.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await waitFor(() => expect(api.read).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Item value")).toHaveTextContent("literal value");
    await act(async () => resolve(ok(value("new value"))));
    expect(screen.getByLabelText("Item value")).toHaveTextContent("new value");
  });
  it("cancels pending reads on unmount so a prior source cannot update another workspace", async () => {
    const first = mount();
    await browse();
    let resolve!: (result: ReturnType<typeof ok<DbItemDetail>>) => void;
    api.read.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "key" }));
    const request = api.read.mock.calls[0]![0];
    first.unmount();
    expect(api.cancel).toHaveBeenCalledWith(request);
    render(<DataBrowser source={{ id: "other", driver: "redis" }} capabilities={capabilities} />);
    await act(async () => resolve(ok(value("private old value"))));
    expect(screen.queryByText("private old value")).toBeNull();
    expect(screen.getByRole("button", { name: "Connect and Browse" })).toBeVisible();
  });
  it("cancels an old value read when refreshed namespaces are now empty", async () => {
    mount();
    await browse();
    let resolve!: (result: ReturnType<typeof ok<DbItemDetail>>) => void;
    api.read.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "key" }));
    const request = api.read.mock.calls[0]![0];
    api.namespaces.mockResolvedValueOnce(ok([]));
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith(request));
    await act(async () => resolve(ok(value("orphan value"))));
    expect(screen.queryByText("orphan value")).toBeNull();
    expect(screen.getByText("Select an item to inspect its value")).toBeVisible();
  });
  it("gives empty keys an accessible label while preserving their opaque ID", async () => {
    api.browse.mockResolvedValueOnce(
      ok({ items: [{ id: "k:", name: "", kind: "string" }], nextCursor: null, mayRepeat: false }),
    );
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Connect and Browse" }));
    fireEvent.click(await screen.findByRole("button", { name: "(empty key)" }));
    await waitFor(() => expect(api.read.mock.calls[0]!.slice(1)).toEqual(["redis-a", ["0"], "k:", null, 50]));
  });
  it("distinguishes same-named Couchbase collections by the full namespace", async () => {
    api.namespaces.mockResolvedValue(
      ok([
        { name: "docs", path: ["bucket", "scope-a", "docs"], kind: "collection" },
        { name: "docs", path: ["bucket", "scope-b", "docs"], kind: "collection" },
      ]),
    );
    render(
      <DataBrowser
        source={{ id: "cb", driver: "couchbase" }}
        capabilities={{ ...capabilities, keyBrowser: false, documentBrowser: true, queryLanguage: "sqlpp" }}
      />,
    );
    await browse();
    fireEvent.click(screen.getByRole("button", { name: "Data namespace" }));
    fireEvent.click(screen.getByRole("option", { name: "bucket / scope-b / docs" }));
    await waitFor(() =>
      expect(api.browse.mock.calls[1]!.slice(1)).toEqual(["cb", ["bucket", "scope-b", "docs"], null, 50, ""]),
    );
  });
});
