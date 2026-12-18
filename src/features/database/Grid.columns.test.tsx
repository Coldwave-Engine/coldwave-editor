import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Grid, type GridRange } from "./Grid";
import { installCellActions } from "./cellActions";
import { installKeyboardDispatcher, useKeymap } from "@/platform/keymap";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 24,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 24, key: index })),
    scrollToIndex: () => {},
  }),
}));
const columns = Array.from({ length: 64 }, (_, index) => ({ name: "field" + index, type: "text" }));
const value = (row: number, col: number) => "r" + row + "c" + col + "_" + "x".repeat(512);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function scrollTo(left: number) {
  const grid = screen.getByRole("grid");
  act(() => {
    grid.scrollLeft = left;
    fireEvent.scroll(grid);
  });
  return grid;
}

it("mounts a bounded horizontal window without shortening the logical grid", () => {
  render(<Grid columns={columns} rowCount={3} value={value} />);
  expect(screen.getAllByRole("columnheader")).toHaveLength(64);
  expect(screen.getAllByRole("gridcell").length).toBeLessThan(36);
  expect(screen.getByRole("grid")).toHaveAttribute("aria-colcount", "64");
  expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "3");
  const header = screen.getAllByRole("columnheader")[0]!;
  expect(header).toHaveAttribute("aria-colindex", "1");
  expect(header.style.gridColumn).toBe("2");
});

it("renders the actual far columns on horizontal scroll and reveals a far search match", () => {
  const select = vi.fn();
  const { rerender } = render(<Grid columns={columns} rowCount={2} value={value} onSelectionChange={select} />);
  scrollTo(48 + 40 * 360);
  expect(screen.queryByText(value(0, 0))).toBeNull();
  expect(screen.getByRole("columnheader", { name: "field40" })).toHaveAttribute("aria-colindex", "41");
  expect(screen.getByText(value(0, 40))).toBeVisible();
  rerender(
    <Grid columns={columns} rowCount={2} value={value} onSelectionChange={select} currentMatch={{ row: 1, col: 63 }} />,
  );
  expect(screen.getByText(value(1, 63))).toBeVisible();
  expect(select).toHaveBeenLastCalledWith({ top: 1, bottom: 1, left: 63, right: 63, lead: { row: 1, col: 63 } });
  expect(screen.getByRole("grid").scrollLeft).toBeGreaterThan(22000);
});

it("copies and pastes logical offscreen columns and moves selection across the window", () => {
  const writeText = vi.fn();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const onEdit = vi.fn();
  const selected: Array<GridRange | null> = [];
  render(
    <Grid
      columns={columns}
      rowCount={2}
      value={value}
      editable
      onEdit={onEdit}
      onSelectionChange={(range) => selected.push(range)}
    />,
  );
  fireEvent.mouseDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
  fireEvent.mouseUp(window);
  const grid = screen.getByRole("grid");
  for (let col = 1; col < 64; col++) fireEvent.keyDown(grid, { key: "ArrowRight", shiftKey: true });
  expect(selected.at(-1)?.lead).toEqual({ row: 0, col: 63 });
  fireEvent.keyDown(grid, { key: "c", ctrlKey: true });
  expect(writeText).toHaveBeenCalledWith(columns.map((_, col) => value(0, col)).join("\t"));
  fireEvent.keyDown(grid, { key: "ArrowDown" });
  fireEvent.paste(grid, { clipboardData: { getData: () => "changed\toutside" } });
  expect(onEdit.mock.calls).toEqual([[1, 63, "changed"]]);
  fireEvent.keyDown(grid, { key: "a", ctrlKey: true });
  fireEvent.keyDown(grid, { key: "c", ctrlKey: true });
  expect(writeText).toHaveBeenLastCalledWith(
    [0, 1].map((row) => columns.map((_, col) => value(row, col)).join("\t")).join("\n"),
  );
});

it("keeps an inline editor and its draft alive while its column scrolls offscreen", () => {
  const onEdit = vi.fn();
  render(<Grid columns={columns} rowCount={2} value={value} editable onEdit={onEdit} />);
  fireEvent.doubleClick(screen.getAllByRole("gridcell")[0]!);
  const editor = screen.getByRole("textbox", { name: "Edit field0" });
  fireEvent.change(editor, { target: { value: "pending exact text" } });
  scrollTo(48 + 60 * 360);
  expect(screen.getByRole("textbox", { name: "Edit field0" })).toBe(editor);
  expect(editor).toHaveValue("pending exact text");
  expect(onEdit).not.toHaveBeenCalled();
  fireEvent.keyDown(editor, { key: "Enter" });
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(0, 0, "pending exact text");
});

it("retains the filter anchor and exact sort index when scrolling away", () => {
  const onFilter = vi.fn();
  const onSort = vi.fn();
  render(
    <Grid
      columns={columns}
      rowCount={1}
      value={value}
      onFilter={onFilter}
      onSort={onSort}
      revealColumn={{ col: 63 }}
    />,
  );
  const header = screen.getByRole("columnheader", { name: /field63/ });
  fireEvent.click(header, { shiftKey: true });
  expect(onSort).toHaveBeenCalledWith("field63", true);
  const filter = within(header).getByRole("button", { name: "Filter field63" });
  fireEvent.click(filter);
  expect(onFilter).toHaveBeenCalledWith(63, filter);
  scrollTo(0);
  expect(filter.isConnected).toBe(true);
  expect(screen.getAllByRole("gridcell").length).toBeLessThan(12);
});

it("reaches an offscreen boolean through cell navigation and retains column resize geometry", () => {
  const columnsWithBoolean = columns.map((column, index) => (index === 50 ? { ...column, type: "boolean" } : column));
  const edit = vi.fn();
  render(
    <Grid
      columns={columnsWithBoolean}
      rowCount={1}
      value={(_, column) => (column === 50 ? "false" : value(0, column))}
      editable
      onEdit={edit}
    />,
  );
  const toggle = screen.getByRole("checkbox", { name: "Toggle field50" });
  expect(toggle.tabIndex).toBe(-1);
  useKeymap.setState({ preset: "intellij-macos", overrides: {} });
  const stopActions = installCellActions();
  const stopKeys = installKeyboardDispatcher();
  try {
    const grid = screen.getByRole("grid");
    act(() => grid.focus());
    for (let column = 0; column < 50; column++) fireEvent.keyDown(grid, { key: "Tab" });
    expect(toggle.closest('[role="gridcell"]')).toHaveAttribute("aria-selected", "true");
    expect(grid.scrollLeft).toBeGreaterThan(0);
    fireEvent.keyDown(grid, { key: " ", code: "Space" });
    expect(edit).toHaveBeenCalledExactlyOnceWith(0, 50, "true");
    edit.mockClear();
    fireEvent.click(toggle);
    expect(edit).toHaveBeenCalledExactlyOnceWith(0, 50, "true");
  } finally {
    stopKeys();
    stopActions();
  }
  const header = screen.getByRole("columnheader", { name: "field0" });
  const resizer = header.lastElementChild!;
  fireEvent.mouseDown(resizer, { button: 0, clientX: 360 });
  fireEvent.mouseMove(window, { buttons: 1, clientX: 460 });
  fireEvent.mouseUp(window);
  expect(header.parentElement!.style.gridTemplateColumns.split(" ")[1]).toBe("460px");
  expect(screen.getAllByRole("gridcell").length).toBeLessThan(12);
});

it("remeasures a hidden or resized viewport and releases its observer on disposal", () => {
  let measure!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const { unmount } = render(<Grid columns={columns} rowCount={1} value={value} />);
  const grid = screen.getByRole("grid");
  const initial = screen.getAllByRole("gridcell").length;
  Object.defineProperty(grid, "clientWidth", { configurable: true, value: 1250 });
  act(() => measure());
  expect(screen.getAllByRole("gridcell").length).toBeGreaterThan(initial);
  Object.defineProperty(grid, "clientWidth", { configurable: true, value: 0 });
  act(() => measure());
  expect(screen.getAllByRole("gridcell").length).toBeLessThanOrEqual(2);
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});
