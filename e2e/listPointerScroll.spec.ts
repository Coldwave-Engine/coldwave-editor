import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures";

async function expectInsideList(option: Locator) {
  await expect
    .poll(() =>
      option.evaluate((element) => {
        const row = element.getBoundingClientRect();
        const viewport = element.closest('[role="listbox"]')!.getBoundingClientRect();
        return row.top >= viewport.top && row.bottom <= viewport.bottom;
      }),
    )
    .toBe(true);
}

for (const pointer of ["inside", "outside"] as const) {
  for (const change of ["Filter rows", "Replace rows", "Shrink viewport"]) {
    test(`reveals the active row after pointer use and ${change.toLowerCase()} with pointer ${pointer}`, async ({
      workbench: page,
    }) => {
      await page.evaluate(async (change) => {
        const reactPath = "/e2e/browser-modules/react.ts";
        const domPath = "/e2e/browser-modules/react-dom.ts";
        const listPath = "/src/ui/List.tsx";
        const react = await import(reactPath);
        const dom = await import(domPath);
        const { createElement, useState } = react.default ?? react;
        const { createRoot } = dom.default ?? dom;
        const { List } = await import(listPath);
        const host = document.createElement("div");
        host.style.cssText = "position:fixed;left:100px;top:100px;width:400px;z-index:100;background:var(--bg-main)";
        document.body.append(host);
        const rows = Array.from({ length: 100 }, (_, i) => `Before item ${i}`);
        function Fixture() {
          const [items, setItems] = useState(rows);
          const [height, setHeight] = useState(320);
          const [active, setActive] = useState(change === "Shrink viewport" ? 13 : 0);
          return createElement(
            "div",
            null,
            createElement(
              "button",
              {
                onClick: () => {
                  if (change === "Filter rows") setItems(rows.slice(20));
                  else if (change === "Replace rows") setItems(rows.map((row) => row.replace("Before", "After")));
                  else setHeight(120);
                },
              },
              change,
            ),
            createElement(
              "div",
              { style: { height, display: "flex", flexDirection: "column" } },
              createElement(List, {
                "aria-label": "Pointer regression",
                items,
                getKey: (row: string) => row,
                renderItem: (row: string) => row,
                activeIndex: active,
                onActiveChange: setActive,
                hoverSelects: true,
              }),
            ),
          );
        }
        createRoot(host).render(createElement(Fixture));
      }, change);
      const list = page.getByRole("listbox", { name: "Pointer regression", exact: true });
      const initial = change === "Shrink viewport" ? "Before item 13" : "Before item 0";
      await list.getByRole("option", { name: initial, exact: true }).hover();
      if (change !== "Shrink viewport") {
        await page.mouse.wheel(0, 480);
        await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(320);
      }
      const changeButton = page.getByRole("button", { name: change, exact: true });
      if (pointer === "inside") {
        await changeButton.focus();
        await changeButton.press("Enter");
      } else await changeButton.click();
      const expected =
        change === "Filter rows" ? "Before item 20" : change === "Replace rows" ? "After item 0" : initial;
      const active = list.getByRole("option", { name: expected, exact: true });
      await expectInsideList(active);
      await expect(active).toHaveAttribute("aria-selected", "true");
    });
  }
}
