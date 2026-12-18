import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function mount(page: Page, kind: "wide" | "values" | "regex" | "editable") {
  await page.evaluate(async (kind) => {
    const reactPath = "/e2e/browser-modules/react.ts";
    const domPath = "/e2e/browser-modules/react-dom.ts";
    const viewPath = "/src/features/database/DataView.tsx";
    const react = await import(reactPath);
    const dom = await import(domPath);
    const { DataView } = await import(viewPath);
    const { createElement, useState, useCallback } = react.default ?? react;
    const { createRoot } = dom.default ?? dom;
    const columns = Array.from({ length: kind === "wide" ? 32 : 1 }, (_, c) => ({ name: "column_" + c, type: "text" }));
    const data =
      kind === "editable"
        ? [["first"], ["second"], ["third"]]
        : kind === "regex"
          ? [["a".repeat(26) + "!"]]
          : Array.from({ length: 1000 }, (_, r) =>
              columns.map((_, c) =>
                kind === "values"
                  ? String(r).padStart(4, "0") + ":" + "x".repeat(32768) + ":target-" + r
                  : r + ":" + c + ":" + "x".repeat(2048) + (r % 10 === 0 && c === 0 ? ":needle" : ":other"),
              ),
            );
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;inset:80px;z-index:100;display:flex;background:var(--bg-main)";
    document.body.append(host);
    function Harness() {
      const [dataset, setDataset] = useState({ rows: data, identity: {} });
      const rows = dataset.rows;
      const [open, setOpen] = useState(true);
      const value = useCallback((r: number, c: number) => rows[r]?.[c] ?? null, [rows]);
      return createElement(
        "div",
        { style: { display: "flex", flexDirection: "column", minHeight: 0, width: "100%" } },
        createElement(
          "button",
          { onClick: () => setDataset({ rows: [columns.map(() => "replacement")], identity: {} }) },
          "Replace loaded page",
        ),
        createElement(DataView, {
          columns,
          rowCount: rows.length,
          dataIdentity: dataset.identity,
          value,
          panel: null,
          onPanelChange: () => {},
          searchOpen: open,
          onSearchOpenChange: setOpen,
          editable: kind === "wide" || kind === "editable",
          onEdit: (r: number, c: number, text: string) => {
            const copy = rows.map((row: string[]) => [...row]);
            copy[r][c] = text;
            setDataset({ ...dataset, rows: copy });
          },
        }),
      );
    }
    createRoot(host).render(createElement(Harness));
  }, kind);
}

test("large loaded pages search, navigate, filter and edit the original row", async ({ workbench: page }) => {
  await mount(page, "wide");
  const search = page.getByRole("search", { name: "Search in results" });
  const input = search.getByRole("textbox", { name: "Search in results" });
  await input.fill("needle");
  await expect(search).toContainText("1/100");
  await input.press("Enter");
  await expect(search).toContainText("2/100");
  await input.press("Shift+Enter");
  await expect(search).toContainText("1/100");
  await search.getByRole("checkbox", { name: "Filter rows" }).check();
  await expect(page.getByRole("grid", { name: "Results" })).toHaveAttribute("aria-rowcount", "100");
  const cell = page.getByRole("gridcell").filter({ hasText: /^0:0:/ }).first();
  await cell.dblclick();
  const edit = page.getByRole("textbox", { name: "Edit column_0" });
  await edit.fill("edited-needle");
  await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("gridcell", { name: "edited-needle", exact: true })).toBeVisible();
  await search.getByRole("checkbox", { name: "Filter rows" }).uncheck();
  await input.fill("edited-needle");
  await expect(search).toContainText("1/1");
});

test("superseded worker searches cannot put an old page back", async ({ workbench: page }) => {
  await mount(page, "wide");
  const search = page.getByRole("search", { name: "Search in results" });
  const input = search.getByRole("textbox", { name: "Search in results" });
  await search.getByRole("checkbox", { name: "Filter rows" }).check();
  await input.fill("needle");
  await page.getByRole("button", { name: "Replace loaded page" }).click();
  await input.fill("replacement");
  await expect(search).toContainText("1/32");
  await expect(page.getByRole("grid", { name: "Results" })).toHaveAttribute("aria-rowcount", "1");
  await input.fill("[");
  await search.getByRole("button", { name: /Regex/ }).click();
  await expect(search).toContainText("Bad regex");
  await expect(page.getByRole("grid", { name: "Results" })).toHaveAttribute("aria-rowcount", "1");
  await input.press("Escape");
  await expect(search).toHaveCount(0);
});

test("expensive regex work can be replaced while the search input stays usable", async ({ workbench: page }) => {
  await mount(page, "regex");
  const search = page.getByRole("search", { name: "Search in results" });
  const input = search.getByRole("textbox", { name: "Search in results" });
  await input.fill("(a+)+$");
  const workerClosed = page.waitForEvent("worker").then((worker) => worker.waitForEvent("close"));
  await search.getByRole("button", { name: /Regex/ }).click();
  await input.fill("!");
  await workerClosed;
  await expect(search).toContainText("1/1");
  await input.fill("[");
  await expect(search).toContainText("Bad regex");
});

test("filter popup bounds its DOM while matching complete large values", async ({ workbench: page }) => {
  await mount(page, "values");
  await page.getByRole("button", { name: "Filter column_0", exact: true }).click();
  const group = page.getByRole("group", { name: "Values", exact: true });
  await expect(group).toBeVisible();
  await expect.poll(() => group.getByRole("checkbox").count()).toBeGreaterThan(0);
  expect(await group.getByRole("checkbox").count()).toBeLessThan(40);
  expect(await group.evaluate((el) => el.textContent!.length)).toBeLessThan(40_000);
  await page.getByRole("textbox", { name: "Search values", exact: true }).fill(":target-987");
  await expect(group.getByRole("checkbox")).toHaveCount(1);
  await group.getByRole("checkbox").uncheck();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("grid", { name: "Results" })).toHaveAttribute("aria-rowcount", "999");
  await page.getByRole("textbox", { name: "Search in results", exact: true }).fill(":target-987");
  await expect(page.getByRole("search", { name: "Search in results" })).toContainText("0 results");
});

test("keyboard users can filter an offscreen value without rendering every option", async ({ workbench: page }) => {
  await mount(page, "values");
  await page.getByRole("button", { name: "Filter column_0", exact: true }).click();
  const values = page.getByRole("listbox", { name: "Values", exact: true });
  await values.focus();
  await values.press("End");
  const last = values.getByRole("option").filter({ hasText: /^0999:/ });
  await expect(last).toBeVisible();
  await values.press("Enter");
  await expect(last.getByRole("checkbox")).not.toBeChecked();
  expect(await values.getByRole("option").count()).toBeLessThan(40);
  await values.press("Enter");
  await expect(last.getByRole("checkbox")).toBeChecked();
  await page.getByRole("textbox", { name: "Search values", exact: true }).fill(":target-987");
  await expect(values.getByRole("option")).toHaveCount(1);
  await values.focus();
  await values.press("Enter");
  await expect(values.getByRole("checkbox")).not.toBeChecked();
  await values.press("Escape");
  await expect(page.getByRole("grid", { name: "Results" })).toHaveAttribute("aria-rowcount", "999");
  await page.getByRole("textbox", { name: "Search in results", exact: true }).fill(":target-987");
  await expect(page.getByRole("search", { name: "Search in results" })).toContainText("0 results");
});

test("committing a plain cell preserves selection for the next keyboard edit", async ({ workbench: page }) => {
  await mount(page, "editable");
  await page.getByRole("gridcell", { name: "first", exact: true }).dblclick();
  const editor = page.getByRole("textbox", { name: "Edit column_0", exact: true });
  await editor.fill("first-edited");
  await editor.press("Enter");
  await expect(page.getByRole("gridcell", { name: "first-edited", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("F2");
  await expect(editor).toHaveValue("second");
  await editor.fill("second-edited");
  await editor.press("Enter");
  await expect(page.getByRole("gridcell", { name: "second-edited", exact: true })).toBeVisible();
  await expect(page.getByRole("gridcell", { name: "first-edited", exact: true })).toBeVisible();
});

test("clicking a filter checkbox then using arrows and Space toggles the active value", async ({ workbench: page }) => {
  await mount(page, "values");
  await page.getByRole("button", { name: "Filter column_0", exact: true }).click();
  const values = page.getByRole("listbox", { name: "Values", exact: true });
  const first = values
    .getByRole("option")
    .filter({ hasText: /^0000:/ })
    .getByRole("checkbox");
  const second = values
    .getByRole("option")
    .filter({ hasText: /^0001:/ })
    .getByRole("checkbox");
  await first.click();
  await expect(first).not.toBeChecked();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(first).not.toBeChecked();
  await expect(second).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("grid", { name: "Results" })).toHaveAttribute("aria-rowcount", "998");
});
