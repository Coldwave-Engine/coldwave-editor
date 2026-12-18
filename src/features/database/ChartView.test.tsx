import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ChartView } from "./ChartView";

const columns = [
  { name: "category", type: "STRING", chartType: "category" as const },
  { name: "amount", type: "INT64", chartType: "exact-number" as const },
];
const coverage = { pageIndex: 1, loadedRows: 2, totalRows: null, hasMore: true, preview: true };

describe("shared result chart", () => {
  it("shows exact values, partial coverage and a keyboard reachable computed table", async () => {
    const user = userEvent.setup();
    render(
      <ChartView
        columns={columns}
        rows={[
          ["first", "9007199254740993"],
          ["second", "2"],
        ]}
        coverage={coverage}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Table preview · Current page: 2 · 2 rows");
    expect(screen.getByRole("status")).not.toHaveTextContent("Total rows");
    expect(screen.getByText(/Plot positions may be approximate/)).toBeVisible();
    const table = screen.getByRole("table", { name: "Chart values" });
    expect(within(table).getByText("9007199254740993")).toBeVisible();
    const region = screen.getByRole("region", { name: "Chart values" });
    // oxlint-disable-next-line no-await-in-loop -- each Tab press is taken after the one before, until the focus arrives
    for (let step = 0; step < 8 && document.activeElement !== region; step++) await user.tab();
    expect(region).toHaveFocus();
  });

  it("switches line and values-table views with the keyboard without querying or paging", async () => {
    const user = userEvent.setup();
    render(
      <ChartView
        columns={columns}
        rows={[
          ["first", "1"],
          ["second", "2"],
        ]}
        coverage={coverage}
      />,
    );
    screen.getByRole("button", { name: "Chart type" }).focus();
    await user.keyboard("{Enter}{ArrowDown}{Enter}");
    expect(screen.getByText(/Lines follow result category order with equal spacing/)).toBeVisible();
    expect(screen.getByRole("img", { name: "Result chart" }).querySelector("polyline")).not.toBeNull();
    screen.getByRole("button", { name: "Chart type" }).focus();
    await user.keyboard("{Enter}{ArrowDown}{Enter}");
    expect(screen.queryByRole("img", { name: "Result chart" })).toBeNull();
    expect(screen.getByRole("table", { name: "Chart values" })).toBeVisible();
  });

  it("limits eligible measures and resets mappings when the result schema changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ChartView
        columns={[...columns, { name: "nested", type: "ARRAY<INT64>", chartType: "unsupported" }]}
        rows={[["a", "1", "[1]"]]}
        coverage={{ pageIndex: 0, loadedRows: 1, totalRows: "1" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Y axis" }));
    expect(within(screen.getByRole("listbox")).queryByText("nested")).toBeNull();
    await user.keyboard("{Escape}");
    rerender(
      <ChartView
        columns={[
          { name: "total", type: "INT64" },
          { name: "new category", type: "STRING" },
        ]}
        rows={[["17", "new"]]}
        coverage={{ pageIndex: 0, loadedRows: 1, totalRows: "1" }}
      />,
    );
    const table = screen.getByRole("table", { name: "Chart values" });
    expect(within(table).getByRole("columnheader", { name: "new category" })).toBeVisible();
    expect(within(table).getByText("17")).toBeVisible();
  });

  it.each([
    ["-1.7976931348623157e308", "1.7976931348623157e308"],
    ["0", "5e-324"],
    ["5e-324", "1.7976931348623157e308"],
  ])("keeps %s and %s inside finite SVG coordinates", (negative, positive) => {
    const { container } = render(
      <ChartView
        columns={[
          { name: "category", type: "STRING" },
          { name: "amount", type: "FLOAT64" },
        ]}
        rows={[
          ["negative", negative],
          ["positive", positive],
        ]}
        coverage={{ pageIndex: 0, loadedRows: 2 }}
      />,
    );
    for (const element of container.querySelectorAll(
      "svg [x], svg [y], svg [height], svg [cy], svg [x1], svg [y1], svg [y2]",
    ))
      for (const name of ["x", "y", "height", "cy", "x1", "y1", "y2"])
        if (element.hasAttribute(name)) expect(Number.isFinite(Number(element.getAttribute(name)))).toBe(true);
    const gridLines = container.querySelectorAll("svg line[class*=chartGrid]");
    expect(new Set([...gridLines].map((line) => line.getAttribute("y1"))).size).toBeGreaterThan(2);
  });

  it("distinguishes SQL NULL from literal text in the accessible values table", () => {
    render(
      <ChartView
        columns={columns}
        rows={[
          [null, "1"],
          ["SQL NULL", "2"],
        ]}
        coverage={{ pageIndex: 0, loadedRows: 2 }}
      />,
    );
    const table = screen.getByRole("table", { name: "Chart values" });
    expect(within(table).getByRole("cell", { name: "SQL NULL" })).toBeVisible();
    expect(within(table).getByRole("cell", { name: "Category value: SQL NULL" })).toBeVisible();
  });
});
