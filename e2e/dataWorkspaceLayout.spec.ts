import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect } from "@playwright/test";

// Exercise the real stylesheet in separate editor-sized containers. Resizing only
// the browser viewport misses the layout a split editor actually receives.
const sheet = readFileSync(new URL("../src/features/database/DataWorkspace.module.css", import.meta.url), "utf8");
const tokens = readFileSync(resolve(process.cwd(), "src/styles/tokens.css"), "utf8");
const pane = (
  id: string,
  width: number,
) => `<section id="${id}" class="workspace" style="width:${width}px;height:500px">
  <header class="header"><span class="headerIdentity"><strong>Fixture source</strong><span class="muted">Redis</span></span></header>
  <div class="browser"><div class="browserBody"><section class="itemList"><div class="tableWrap">Keys</div></section><section class="inspector"><header class="inspectorHeader">Item value</header><div class="preview">Synthetic value</div></section></div></div>
</section>`;

for (const theme of ["light", "dark"] as const) {
  test(`Ledger responds to each editor pane width in ${theme} mode`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.setContent(
      `<html data-theme="${theme}"><head><style>${tokens}\n*{box-sizing:border-box}body{margin:0;display:flex;gap:16px;font:var(--fs-ui) var(--font-ui)}${sheet}</style></head><body>${pane("narrow", 320)}${pane("medium", 560)}${pane("wide", 680)}</body></html>`,
    );
    const layout = await page.evaluate(() =>
      Object.fromEntries(
        ["narrow", "medium", "wide"].map((id) => {
          const root = document.getElementById(id)!;
          const list = root.querySelector(".itemList")!.getBoundingClientRect();
          const inspector = root.querySelector(".inspector")!.getBoundingClientRect();
          return [
            id,
            {
              list: { x: list.x, y: list.y, width: list.width, bottom: list.bottom },
              inspector: { x: inspector.x, y: inspector.y, width: inspector.width },
              headerDirection: getComputedStyle(root.querySelector(".headerIdentity")!).flexDirection,
              display: getComputedStyle(root).display,
              browserDisplay: getComputedStyle(root.querySelector(".browser")!).display,
              inspectorDisplay: getComputedStyle(root.querySelector(".inspector")!).display,
              scrollWidth: root.scrollWidth,
              width: root.clientWidth,
            },
          ];
        }),
      ),
    );
    for (const id of ["narrow", "medium", "wide"]) {
      expect(layout[id]!.display).toBe("flex");
      expect(layout[id]!.browserDisplay).toBe("flex");
      expect(layout[id]!.inspectorDisplay).toBe("flex");
    }
    for (const id of ["narrow", "medium"]) {
      expect(layout[id]!.inspector.y).toBeGreaterThanOrEqual(layout[id]!.list.bottom - 1);
      expect(layout[id]!.inspector.width).toBeGreaterThanOrEqual(layout[id]!.width - 1);
      expect(layout[id]!.scrollWidth).toBeLessThanOrEqual(layout[id]!.width);
    }
    expect(layout.narrow!.headerDirection).toBe("column");
    expect(layout.medium!.headerDirection).toBe("row");
    expect(layout.wide!.inspector.y).toBe(layout.wide!.list.y);
    expect(layout.wide!.inspector.x).toBeGreaterThan(layout.wide!.list.x);
    expect(layout.wide!.headerDirection).toBe("row");
    await page.locator("html").evaluate((el) => el.setAttribute("data-compact", ""));
    await expect(page.locator("#narrow .headerIdentity")).toHaveCSS("flex-direction", "column");
    await expect(page.locator("#wide .headerIdentity")).toHaveCSS("flex-direction", "row");
  });
}
