import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { InsightCanvas } from "./Canvas";
import { defaultConfig, type InsightData } from "./model";
const data: InsightData = {
  columns: [
    { name: "region", type: "STRING" },
    { name: "amount", type: "FLOAT64" },
  ],
  rows: [
    ["North", "1.79e308"],
    ["South", "-1.79e308"],
  ],
  coverage: { pageIndex: 0, loadedRows: 2 },
  query: { sourceId: "s", driver: "sqlite", sql: "select 1" },
};
describe("interactive chart canvas", () => {
  it("opens chart configuration on demand and restores keyboard focus on Escape", async () => {
    const user = userEvent.setup(),
      configure = vi.fn();
    render(
      <InsightCanvas
        {...data}
        config={defaultConfig(data)}
        onConfig={configure}
        onDrill={() => {}}
        svgRef={createRef<SVGSVGElement>()}
      />,
    );
    expect(screen.queryByRole("textbox", { name: "Chart title" })).toBeNull();
    const settings = screen.getByRole("button", { name: "Chart settings" });
    settings.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "Chart settings" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Line" }));
    expect(configure).toHaveBeenCalledWith({ kind: "line" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Chart settings" })).toBeNull();
    expect(settings).toHaveFocus();
  });
  it("keeps extreme numeric coordinates finite and uses one keyboard stop for marks", async () => {
    const user = userEvent.setup(),
      drill = vi.fn();
    const svg = createRef<SVGSVGElement>();
    render(<InsightCanvas {...data} config={defaultConfig(data)} onConfig={() => {}} onDrill={drill} svgRef={svg} />);
    expect(svg.current?.outerHTML).not.toMatch(/NaN|Infinity/);
    const north = screen.getByRole("button", { name: "Show loaded rows for North" }),
      south = screen.getByRole("button", { name: "Show loaded rows for South" });
    expect(north).toHaveAttribute("tabindex", "0");
    expect(south).toHaveAttribute("tabindex", "-1");
    north.focus();
    await user.keyboard("{ArrowRight}{Enter}");
    expect(south).toHaveFocus();
    expect(drill).toHaveBeenCalledWith({ column: 0, value: "South" });
    expect(screen.getByRole("tooltip")).toHaveTextContent("-1.79e308");
  });

  it("compacts vertical padding in short panes (< 180px) so bars retain more plot area at 18px UI font", () => {
    const origRO = globalThis.ResizeObserver;
    const origGetCS = window.getComputedStyle;
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    const svg = createRef<SVGSVGElement>();
    const simple: InsightData = {
      columns: [
        { name: "region", type: "STRING" },
        { name: "amount", type: "INT64" },
      ],
      rows: [
        ["North", "100"],
        ["South", "50"],
      ],
      coverage: { pageIndex: 0, loadedRows: 2 },
      query: { sourceId: "s", driver: "postgres", sql: "select 1" },
    };
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(120);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
      const style = origGetCS(el);
      return new Proxy(style, {
        get(target, prop) {
          if (prop === "getPropertyValue") {
            return (name: string) => (name === "--fs-small" ? "17px" : target.getPropertyValue(name));
          }
          const val = Reflect.get(target, prop, target);
          return typeof val === "function" ? val.bind(target) : val;
        },
      });
    });

    try {
      render(
        <InsightCanvas
          {...simple}
          config={defaultConfig(simple)}
          onConfig={() => {}}
          onDrill={() => {}}
          svgRef={svg}
        />,
      );
      const northBar = screen.getByRole("button", { name: "Show loaded rows for North" });
      const barHeight = Number(northBar.getAttribute("height"));
      // Without compactPlot, 120 - 12 - 44 = 64px max; with compactPlot (120 - 8 - 39 = 73px), max bar > 68px
      expect(barHeight).toBeGreaterThan(68);
    } finally {
      globalThis.ResizeObserver = origRO;
      vi.restoreAllMocks();
    }
  });
});
