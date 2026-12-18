import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DataView } from "./DataView";
import { Grid } from "./Grid";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 24,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 24, key: index })),
    scrollToIndex: () => {},
    cancelScroll: () => {},
  }),
}));

const columns = [{ name: "note", type: "text" }];
const value = (row: number) => ["needle first", "needle second", "needle third"][row]!;

function SearchResults() {
  const [searchOpen, setSearchOpen] = useState(true);
  return (
    <DataView
      columns={columns}
      rowCount={3}
      value={value}
      panel={null}
      onPanelChange={() => {}}
      searchOpen={searchOpen}
      onSearchOpenChange={setSearchOpen}
    />
  );
}

const searchInput = () => screen.getByRole("textbox", { name: "Search in results" });
const searchBar = () => within(screen.getByRole("search", { name: "Search in results" }));

it.each(["Match Case", "Previous Occurrence", "Close"])(
  "activates the focused search toolbar %s button with Enter",
  async (name) => {
    const user = userEvent.setup();
    render(<SearchResults />);
    await user.type(searchInput(), "needle");
    expect(searchBar().getByText("1/3")).toBeVisible();
    const button = searchBar().getByRole("button", { name });
    button.focus();
    await user.keyboard("{Enter}");
    if (name === "Close") expect(screen.queryByRole("search")).toBeNull();
    else if (name === "Previous Occurrence") expect(searchBar().getByText("3/3")).toBeVisible();
    else {
      expect(button).toHaveAttribute("aria-pressed", "true");
      expect(searchBar().getByText("1/3")).toBeVisible();
    }
  },
);

it("retains input Enter, Shift+Enter, F3 and Escape search navigation", async () => {
  const user = userEvent.setup();
  render(<SearchResults />);
  await user.type(searchInput(), "needle");
  await user.keyboard("{Enter}");
  expect(searchBar().getByText("2/3")).toBeVisible();
  await user.keyboard("{Shift>}{Enter}{/Shift}");
  expect(searchBar().getByText("1/3")).toBeVisible();
  searchBar().getByRole("button", { name: "Match Case" }).focus();
  await user.keyboard("{F3}");
  expect(searchBar().getByText("2/3")).toBeVisible();
  await user.keyboard("{Shift>}{F3}{/Shift}");
  expect(searchBar().getByText("1/3")).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("search")).toBeNull();
});

it.each(["Enter", "F3", "Escape"])("ignores consumed or composing search %s events", (key) => {
  render(<SearchResults />);
  fireEvent.change(searchInput(), { target: { value: "needle" } });
  const input = searchInput();
  const consumed = createEvent.keyDown(input, { key, bubbles: true, cancelable: true });
  consumed.preventDefault();
  fireEvent(input, consumed);
  expect(searchBar().getByText("1/3")).toBeVisible();
  fireEvent.keyDown(input, { key, isComposing: true });
  expect(searchBar().getByText("1/3")).toBeVisible();
  fireEvent.keyDown(input, { key, keyCode: 229 });
  expect(searchBar().getByText("1/3")).toBeVisible();
});

it.each(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"])(
  "focuses a fresh result, moves with %s and continues editing by keyboard",
  async (key) => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onSelectionChange = vi.fn();
    render(
      <Grid
        columns={columns}
        rowCount={3}
        value={value}
        editable
        onEdit={onEdit}
        onSelectionChange={onSelectionChange}
      />,
    );
    await user.tab();
    const grid = screen.getByRole("grid");
    expect(grid).toHaveFocus();
    expect(onSelectionChange).toHaveBeenLastCalledWith({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      lead: { row: 0, col: 0 },
    });
    await user.keyboard(`{${key}}`);
    const row = key === "ArrowDown" ? 1 : 0;
    expect(onSelectionChange).toHaveBeenLastCalledWith({
      top: row,
      bottom: row,
      left: 0,
      right: 0,
      lead: { row, col: 0 },
    });
    await user.keyboard("{F2}");
    const editor = screen.getByRole("textbox", { name: "Edit note" });
    expect(editor).toHaveValue(value(row));
    await user.clear(editor);
    await user.type(editor, "9007199254740993");
    await user.keyboard("{Enter}");
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(row, 0, "9007199254740993");
    expect(grid).toHaveFocus();
    await user.keyboard("{ArrowDown}{F2}");
    expect(screen.getByRole("textbox", { name: "Edit note" })).toHaveValue(value(row + 1));
  },
);

it("does not seed selection from unrelated keys, consumed arrows or IME events", () => {
  const onSelectionChange = vi.fn();
  render(<Grid columns={columns} rowCount={3} value={value} editable onSelectionChange={onSelectionChange} />);
  const grid = screen.getByRole("grid");
  for (const key of ["x", "Enter", "Escape", "F2"]) fireEvent.keyDown(grid, { key });
  for (const modifier of ["ctrlKey", "metaKey", "altKey"])
    fireEvent.keyDown(grid, { key: "ArrowDown", [modifier]: true });
  const consumed = createEvent.keyDown(grid, { key: "ArrowDown", bubbles: true, cancelable: true });
  consumed.preventDefault();
  fireEvent(grid, consumed);
  fireEvent.keyDown(grid, { key: "ArrowDown", isComposing: true });
  fireEvent.keyDown(grid, { key: "ArrowDown", keyCode: 229 });
  expect(onSelectionChange).toHaveBeenLastCalledWith(null);
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
  expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ lead: { row: 0, col: 0 } }));
  fireEvent.keyDown(grid, { key: "F2", isComposing: true });
  fireEvent.keyDown(grid, { key: "F2", keyCode: 229 });
  const consumedEdit = createEvent.keyDown(grid, { key: "F2", bubbles: true, cancelable: true });
  consumedEdit.preventDefault();
  fireEvent(grid, consumedEdit);
  expect(screen.queryByRole("textbox")).toBeNull();
});

it.each(["rows", "columns"])("does not seed a selection in a grid with no %s", (empty) => {
  const onEdit = vi.fn();
  const onSelectionChange = vi.fn();
  render(
    <Grid
      columns={empty === "columns" ? [] : columns}
      rowCount={empty === "rows" ? 0 : 3}
      value={value}
      editable
      onEdit={onEdit}
      onSelectionChange={onSelectionChange}
    />,
  );
  const grid = screen.getByRole("grid");
  grid.focus();
  fireEvent.keyDown(grid, { key: "ArrowDown" });
  fireEvent.keyDown(grid, { key: "F2" });
  expect(onSelectionChange).toHaveBeenLastCalledWith(null);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(onEdit).not.toHaveBeenCalled();
});

it("requires deliberate navigation after a page mapping replacement before editing the new first row", () => {
  const onEdit = vi.fn();
  const { rerender } = render(
    <Grid columns={columns} rowCount={3} value={value} rowMapping={{}} editable onEdit={onEdit} />,
  );
  fireEvent.mouseDown(screen.getAllByRole("gridcell")[2]!, { button: 0 });
  fireEvent.mouseUp(window);
  rerender(
    <Grid
      columns={columns}
      rowCount={2}
      value={(row) => ["replacement first", "replacement second"][row]!}
      rowMapping={{}}
      editable
      onEdit={onEdit}
    />,
  );
  const grid = screen.getByRole("grid");
  fireEvent.keyDown(grid, { key: "F2" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(onEdit).not.toHaveBeenCalled();
  fireEvent.keyDown(grid, { key: "ArrowDown" });
  fireEvent.keyDown(grid, { key: "F2" });
  expect(screen.getByRole("textbox", { name: "Edit note" })).toHaveValue("replacement first");
});

it("does not seed grid selection from navigation inside a header control", () => {
  const onSelectionChange = vi.fn();
  render(
    <Grid columns={columns} rowCount={3} value={value} onFilter={() => {}} onSelectionChange={onSelectionChange} />,
  );
  const filter = screen.getByRole("button", { name: "Filter note" });
  filter.focus();
  fireEvent.keyDown(filter, { key: "ArrowDown" });
  expect(onSelectionChange).toHaveBeenLastCalledWith(null);
});
