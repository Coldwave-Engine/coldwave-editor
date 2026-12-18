import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DataView } from "./DataView";
import { Grid } from "./Grid";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 24,
    getVirtualItems: () =>
      Array.from({ length: Math.min(count, 30) }, (_, index) => ({ index, start: index * 24, key: index })),
    scrollToIndex: () => {},
    cancelScroll: () => {},
    measure: () => {},
  }),
}));
class SearchWorker {
  static instances: SearchWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  messages: unknown[] = [];
  terminated = false;
  constructor() {
    SearchWorker.instances.push(this);
  }
  postMessage(message: unknown) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}
beforeEach(() => {
  SearchWorker.instances = [];
  vi.stubGlobal("Worker", SearchWorker);
});
afterEach(() => vi.unstubAllGlobals());
const columns = [
  { name: "id", type: "int" },
  { name: "note", type: "text" },
];
const value = (row: number, col: number) => (col === 0 ? String(row) : row === 0 || row === 2 ? "needle" : "other");
const props = { columns, rowCount: 1000, value, panel: null, onPanelChange: () => {}, searchOpen: true } as const;
const search = (query: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Search in results" }), { target: { value: query } });

it("keeps large-page search pending until the worker replies and maps filtered edits to source rows", async () => {
  const onEdit = vi.fn();
  render(<DataView {...props} editable onEdit={onEdit} />);
  search("needle");
  expect(screen.getByText("Searching…")).toBeVisible();
  expect(screen.queryByText("0 results")).toBeNull();
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  const first = SearchWorker.instances[0]!;
  await act(async () => first.emit({ type: "result", result: { order: null, matches: new Float64Array([1, 5]) } }));
  expect(screen.getByText("1/2")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Next Occurrence/ }));
  expect(screen.getByText("2/2")).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: "Filter rows" }));
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(2));
  await act(async () =>
    SearchWorker.instances[1]!.emit({
      type: "result",
      result: { order: new Float64Array([0, 2]), matches: new Float64Array([1, 3]) },
    }),
  );
  expect(screen.getAllByRole("row")).toHaveLength(3);
  fireEvent.doubleClick(screen.getAllByRole("gridcell").filter((cell) => cell.textContent === "needle")[1]!);
  const editor = screen.getByRole("textbox", { name: "Edit note" });
  fireEvent.change(editor, { target: { value: "changed" } });
  fireEvent.keyDown(editor, { key: "Enter" });
  expect(onEdit).toHaveBeenCalledWith(2, 1, "changed");
});

it("terminates obsolete searches and refuses replies from replaced pages", async () => {
  const view = render(<DataView {...props} />);
  search("needle");
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  const old = SearchWorker.instances[0]!;
  const replacement = (_row: number, col: number) => (col === 0 ? "new-id" : "replacement");
  view.rerender(<DataView {...props} value={replacement} />);
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(2));
  expect(old.terminated).toBe(true);
  await act(async () =>
    old.emit({ type: "result", result: { order: new Float64Array([999]), matches: new Float64Array([0]) } }),
  );
  expect(screen.getByText("Searching…")).toBeVisible();
  expect(screen.queryByText("1/1")).toBeNull();
  search("");
  expect(SearchWorker.instances[1]!.terminated).toBe(true);
  expect(screen.queryByText("Searching…")).toBeNull();
});

it("runs even small regex searches in a worker and reports invalid regex without dispatching", async () => {
  render(<DataView {...props} rowCount={1} />);
  fireEvent.click(screen.getByRole("button", { name: /Regex/ }));
  search("(needle)+$");
  expect(screen.getByText("Searching…")).toBeVisible();
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  search("[");
  expect(screen.getByText("Bad regex")).toBeVisible();
  expect(SearchWorker.instances[0]!.terminated).toBe(true);
  expect(SearchWorker.instances).toHaveLength(1);
});

it("keeps worker failure explicit instead of claiming no matches", async () => {
  render(<DataView {...props} />);
  search("needle");
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  await act(async () => SearchWorker.instances[0]!.onerror?.({ preventDefault() {} } as ErrorEvent));
  expect(screen.getByText("Search failed")).toBeVisible();
  expect(screen.queryByText("0 results")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(2));
  expect(screen.getByText("Searching…")).toBeVisible();
});

it("retains completed filtered rows during a new search only for the same dataset", async () => {
  const view = render(<DataView {...props} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Filter rows" }));
  search("needle");
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  await act(async () =>
    SearchWorker.instances[0]!.emit({
      type: "result",
      result: { order: new Float64Array([0, 2]), matches: new Float64Array([1, 3]) },
    }),
  );
  expect(screen.getAllByRole("row")).toHaveLength(3);
  search("needles");
  expect(screen.getByText("Searching…")).toBeVisible();
  expect(screen.getAllByRole("row")).toHaveLength(3);
  expect(screen.queryByText("1/2")).toBeNull();
  const replacement = () => "replacement";
  view.rerender(<DataView {...props} value={replacement} />);
  expect(screen.getAllByRole("row")).toHaveLength(31);
});

it("fails a bad source getter and sends only one bounded chunk per worker acknowledgement", async () => {
  let calls = 0;
  const get = (_row: number, _col: number) => {
    calls++;
    if (calls === 301) throw new Error("source replaced");
    return "x";
  };
  render(<DataView {...props} value={get} />);
  search("x");
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  const worker = SearchWorker.instances[0]!;
  calls = 0;
  expect(worker.messages).toHaveLength(1);
  await act(async () => worker.emit({ type: "next" }));
  expect(calls).toBe(256);
  expect(worker.messages).toHaveLength(2);
  await act(async () => worker.emit({ type: "next" }));
  expect(screen.getByText("Search failed")).toBeVisible();
  expect(worker.terminated).toBe(true);
});

it("cancels an inline draft before an asynchronous result changes its source row", async () => {
  const onEdit = vi.fn();
  render(<DataView {...props} editable onEdit={onEdit} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Filter rows" }));
  search("needle");
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  fireEvent.doubleClick(screen.getAllByRole("gridcell")[3]!);
  const editor = screen.getByRole("textbox", { name: "Edit note" });
  fireEvent.change(editor, { target: { value: "old row draft" } });
  await act(async () =>
    SearchWorker.instances[0]!.emit({
      type: "result",
      result: { order: new Float64Array([0, 2]), matches: new Float64Array([1, 3]) },
    }),
  );
  expect(screen.queryByRole("textbox", { name: "Edit note" })).toBeNull();
  fireEvent.keyDown(editor, { key: "Enter" });
  expect(onEdit).not.toHaveBeenCalled();
});

it("clears an obsolete grid selection before paste or edit shortcuts can write", () => {
  const onEdit = vi.fn();
  const view = render(<Grid columns={columns} rowCount={3} value={value} editable onEdit={onEdit} rowMapping={{}} />);
  fireEvent.mouseDown(screen.getAllByRole("gridcell")[3]!, { button: 0 });
  view.rerender(<Grid columns={columns} rowCount={3} value={value} editable onEdit={onEdit} rowMapping={{}} />);
  fireEvent.paste(screen.getByRole("grid"), { clipboardData: { getData: () => "replacement" } });
  fireEvent.keyDown(screen.getByRole("grid"), { key: "F2" });
  expect(onEdit).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: "Edit note" })).toBeNull();
});

it.each(["record", "value"] as const)(
  "discards the %s panel draft when an identical-looking page replaces its source",
  (panel) => {
    const onEdit = vi.fn();
    const same = (_row: number, col: number) => (col === 0 ? "id" : "same");
    const view = render(<DataView {...props} rowCount={3} value={same} panel={panel} editable onEdit={onEdit} />);
    fireEvent.mouseDown(screen.getAllByRole("gridcell")[3]!, { button: 0 });
    const editor = screen.getByRole("textbox", { name: panel === "value" ? "Value of note" : /note/ });
    fireEvent.change(editor, { target: { value: "old page draft" } });
    view.rerender(
      <DataView {...props} rowCount={3} value={(row, col) => same(row, col)} panel={panel} editable onEdit={onEdit} />,
    );
    expect(screen.queryByDisplayValue("old page draft")).toBeNull();
    fireEvent.keyDown(editor, { key: "Enter", metaKey: true });
    expect(onEdit).not.toHaveBeenCalled();
  },
);

it("virtualizes bounded filter labels while searching full values in a cancellable worker", async () => {
  const get = (row: number) => `${String(row).padStart(4, "0")}:${"x".repeat(32_000)}:tail`;
  render(<DataView {...props} value={get} />);
  fireEvent.click(screen.getByRole("button", { name: "Filter note" }));
  const values = screen.getByRole("group", { name: "Values" });
  expect(within(values).getAllByRole("checkbox").length).toBeLessThan(40);
  expect(values.textContent!.length).toBeLessThan(40_000);
  fireEvent.change(screen.getByRole("textbox", { name: "Search values" }), { target: { value: "tail" } });
  await waitFor(() => expect(SearchWorker.instances).toHaveLength(1));
  expect(screen.getByText("Searching…")).toBeVisible();
  const worker = SearchWorker.instances[0]!;
  await act(async () => worker.emit({ type: "next" }));
  const chunk = (worker.messages[1] as { chunk: { parts: string[] } }).chunk;
  expect(chunk.parts[0]!.endsWith(":tail")).toBe(true);
  expect(chunk.parts.reduce((n, part) => n + part.length, 0)).toBeLessThanOrEqual(64_000);
  await act(async () =>
    worker.emit({ type: "result", result: { order: new Float64Array([999]), matches: new Float64Array([0]) } }),
  );
  expect(within(values).getAllByRole("checkbox")).toHaveLength(1);
  expect(within(values).getByRole("checkbox").getAttribute("aria-label") ?? values.textContent).toContain("0999:");
});

it("reaches offscreen filter values with End and toggles only once without dropping unlisted values", () => {
  const get = vi.fn((row: number) => String(row).padStart(4, "0"));
  render(<DataView {...props} rowCount={1001} value={get} />);
  fireEvent.click(screen.getByRole("button", { name: "Filter note" }));
  const list = screen.getByRole("listbox", { name: "Values" });
  fireEvent.keyDown(list, { key: "End" });
  fireEvent.keyDown(list, { key: "Enter" });
  // A checked value is one the rows are kept for (l0ng-ai/openidea#6067): the last one alone.
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "1");
  const first = within(screen.getByRole("group", { name: "Values" })).getAllByRole("checkbox")[0]!;
  get.mockClear();
  fireEvent.click(first);
  expect(first).toBeChecked();
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "2");
  expect(get.mock.calls.filter(([row]) => row === 999)).toHaveLength(1);
});

it("resets popup keyboard position after narrowing and supports Space toggling", async () => {
  const get = (row: number) => String(row).padStart(4, "0");
  render(<DataView {...props} value={get} />);
  fireEvent.click(screen.getByRole("button", { name: "Filter note" }));
  const list = screen.getByRole("listbox", { name: "Values" });
  fireEvent.keyDown(list, { key: "End" });
  fireEvent.change(screen.getByRole("textbox", { name: "Search values" }), { target: { value: "0999" } });
  fireEvent.keyDown(list, { key: "Enter" });
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "1");
  fireEvent.keyDown(list, { key: " " });
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "1000");
});

it("keeps the selected source row after a plain edit replaces its displayed-value getter", () => {
  const rows = [
    ["0", "first"],
    ["1", "second"],
  ];
  function EditablePage() {
    const [edits, setEdits] = useState<Record<string, string | null>>({});
    return (
      <DataView
        {...{ ...props, dataIdentity: rows }}
        rowCount={rows.length}
        editable
        value={(row, col) => edits[`${row}:${col}`] ?? rows[row]![col]!}
        onEdit={(row, col, text) => setEdits((old) => ({ ...old, [`${row}:${col}`]: text }))}
      />
    );
  }
  render(<EditablePage />);
  fireEvent.mouseDown(screen.getAllByRole("gridcell")[1]!, { button: 0 });
  fireEvent.keyDown(screen.getByRole("grid"), { key: "F2" });
  const editor = screen.getByRole("textbox", { name: "Edit note" });
  fireEvent.change(editor, { target: { value: "changed" } });
  fireEvent.keyDown(editor, { key: "Enter" });
  fireEvent.keyDown(screen.getByRole("grid"), { key: "ArrowDown" });
  fireEvent.keyDown(screen.getByRole("grid"), { key: "F2" });
  expect(screen.getByRole("textbox", { name: "Edit note" })).toHaveValue("second");
});

it("uses the active list row for Space after a pointer-selected checkbox and ArrowDown", async () => {
  const user = userEvent.setup();
  render(<DataView {...props} rowCount={3} value={(row) => String(row)} />);
  await user.click(screen.getByRole("button", { name: "Filter note" }));
  const values = screen.getByRole("group", { name: "Values" });
  const checkboxes = within(values).getAllByRole("checkbox");
  await user.click(checkboxes[0]!);
  expect(checkboxes[0]).toBeChecked();
  await user.keyboard("{ArrowDown} ");
  expect(checkboxes[0]).toBeChecked();
  expect(checkboxes[1]).toBeChecked();
  expect(checkboxes[2]).not.toBeChecked();
});

it.each([null, "record", "value"] as const)(
  "invalidates the %s editor when explicit page identity changes with the same getter",
  (panel) => {
    const onEdit = vi.fn();
    const view = render(<DataView {...props} rowCount={3} dataIdentity={{}} panel={panel} editable onEdit={onEdit} />);
    fireEvent.mouseDown(screen.getAllByRole("gridcell")[3]!, { button: 0 });
    if (panel === null) fireEvent.keyDown(screen.getByRole("grid"), { key: "F2" });
    const editor = screen.getByRole("textbox", {
      name: panel === null ? "Edit note" : panel === "value" ? "Value of note" : /note/,
    });
    fireEvent.change(editor, { target: { value: "old page draft" } });
    view.rerender(<DataView {...props} rowCount={3} dataIdentity={{}} panel={panel} editable onEdit={onEdit} />);
    expect(screen.queryByDisplayValue("old page draft")).toBeNull();
    fireEvent.keyDown(editor, { key: "Enter", metaKey: true });
    expect(onEdit).not.toHaveBeenCalled();
  },
);

it("invalidates active search results when page identity changes independently of its getter", async () => {
  const view = render(<DataView {...props} dataIdentity={{}} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Filter rows" }));
  search("needle");
  const old = SearchWorker.instances[0]!;
  await act(async () =>
    old.emit({ type: "result", result: { order: new Float64Array([999]), matches: new Float64Array([1]) } }),
  );
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "1");
  view.rerender(<DataView {...props} dataIdentity={{}} />);
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "1000");
  expect(screen.getByText("Searching…")).toBeVisible();
  expect(SearchWorker.instances).toHaveLength(2);
  await act(async () =>
    old.emit({ type: "result", result: { order: new Float64Array([999]), matches: new Float64Array([1]) } }),
  );
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "1000");
});

it("refreshes an open value popup when page identity changes with the same getter", () => {
  let rows = [
    ["0", "old-a"],
    ["1", "old-b"],
  ];
  const get = (row: number, col: number) => rows[row]![col]!;
  const view = render(<DataView {...props} rowCount={2} value={get} dataIdentity={rows} />);
  fireEvent.click(screen.getByRole("button", { name: "Filter note" }));
  expect(screen.getByRole("checkbox", { name: "old-a" })).not.toBeChecked();
  rows = [
    ["0", "new-a"],
    ["1", "new-b"],
  ];
  view.rerender(<DataView {...props} rowCount={2} value={get} dataIdentity={rows} />);
  expect(screen.queryByRole("checkbox", { name: "old-a" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "new-a" })).not.toBeChecked();
});

it.each(["filter", "sort"] as const)(
  "recomputes local %s order when page identity changes with the same getter",
  (shape) => {
    let rows = [
      ["0", "a"],
      ["1", "b"],
    ];
    const get = (row: number, col: number) => rows[row]![col]!;
    const view = render(<DataView {...props} rowCount={2} value={get} dataIdentity={rows} />);
    if (shape === "filter") {
      fireEvent.click(screen.getByRole("button", { name: "Filter note" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "a" }));
    } else fireEvent.click(screen.getByRole("columnheader", { name: "note" }));
    rows = [
      ["0", "b"],
      ["1", "a"],
    ];
    view.rerender(<DataView {...props} rowCount={2} value={get} dataIdentity={rows} />);
    expect(screen.getAllByRole("gridcell")[1]).toHaveTextContent("a");
    expect(screen.getAllByRole("gridcell")[0]).toHaveTextContent("1");
  },
);
