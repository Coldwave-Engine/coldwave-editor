import { expect, test } from "./fixtures";

for (const theme of ["light", "dark"]) {
  test(`query plan fits its own narrow container and retains long data (${theme})`, async ({ workbench: page }) => {
    const operation = "Index Scan";
    const params =
      "orders_customer_created_idx · " + "customer_id = 900719925474099312345 AND ".repeat(12) + "active = true";
    const property = "commerce/" + "long-property-value/".repeat(24);
    await page.evaluate(
      async ({ theme, operation, params, property }) => {
        const reactPath = "/@id/react";
        const domPath = "/@id/react-dom/client";
        const viewPath = "/src/features/database/ResultsView.tsx";
        const storePath = "/src/features/database/store.ts";
        const react = await import(reactPath);
        const dom = await import(domPath);
        const { createElement } = react.default ?? react;
        const { createRoot } = dom.default ?? dom;
        const { ResultsView } = await import(viewPath);
        const { useDatabase } = await import(storePath);
        const text = "SELECT * FROM commerce.orders";
        const tab = {
          id: 9902,
          title: "Plan fixture",
          path: "plan-fixture.sql",
          sourceId: "plan-fixture",
          outcome: { statement: { from: 0, to: text.length, text }, error: null, result: null },
          plan: [{ parent: null, operation, params, properties: [{ name: "Index path", value: property }] }],
        };
        useDatabase.setState({
          sources: [{ id: "plan-fixture", name: "Commerce", driver: "postgres", readOnly: true }],
          results: [tab],
          activeResult: tab.id,
          output: [],
        });
        document.documentElement.dataset.theme = theme;
        const host = document.createElement("section");
        host.id = "plan-layout-fixture";
        host.style.cssText =
          "position:fixed;left:20px;top:100px;width:800px;height:480px;z-index:100;background:var(--bg-app)";
        document.body.append(host);
        createRoot(host).render(createElement(ResultsView));
      },
      { theme, operation, params, property },
    );
    const fixture = page.locator("#plan-layout-fixture");
    const header = fixture.locator("span").filter({ hasText: /^Params$/ });
    const properties = fixture.getByRole("table", { name: "Plan node properties" });
    await expect(header).toBeVisible();
    await fixture.getByText(operation, { exact: true }).click();
    await expect(properties.getByText(property, { exact: true })).toBeVisible();
    for (const width of [1200, 800, 480, 360]) {
      await fixture.evaluate((host, width) => {
        host.style.width = `${width}px`;
        for (const node of host.querySelectorAll<HTMLElement>("*")) {
          node.scrollLeft = 0;
          node.scrollTop = 0;
        }
      }, width);
      const layout = await header.evaluate((params) => {
        const header = params.parentElement!;
        const tree = header.parentElement!;
        const properties = document.querySelector('table[aria-label="Plan node properties"]')!;
        const p = params.getBoundingClientRect();
        const h = header.getBoundingClientRect();
        const t = tree.getBoundingClientRect();
        const table = (properties.closest('[role="region"]') ?? properties).getBoundingClientRect();
        return {
          headerContained: p.left >= h.left && p.right <= h.right + 1,
          panesSeparate: t.right <= table.left + 1 || t.bottom <= table.top + 1,
          outerFits:
            document.querySelector("#plan-layout-fixture")!.scrollWidth <=
            document.querySelector("#plan-layout-fixture")!.clientWidth + 1,
        };
      });
      await fixture.screenshot({ path: `../plan-${theme}-${width}.png`, animations: "disabled" });
      expect.soft(layout, `plan layout at ${width}px in a 1400px window`).toEqual({
        headerContained: true,
        panesSeparate: true,
        outerFits: true,
      });
      await expect(fixture.getByRole("tree", { name: "Query plan" }).getByText(params, { exact: true })).toHaveText(
        params,
      );
      await expect(properties.getByText(property, { exact: true })).toHaveText(property);
      const propertyLabelWidth = await properties
        .getByRole("columnheader", { name: "Property", exact: true })
        .evaluate((node) => node.getBoundingClientRect().width);
      expect.soft(propertyLabelWidth, "property label remains readable").toBeGreaterThanOrEqual(80);
      const parameterAlignment = await fixture
        .getByRole("tree", { name: "Query plan" })
        .getByText(params, { exact: true })
        .evaluate((node) => {
          const header = [...document.querySelectorAll("#plan-layout-fixture span")].find(
            (span) => span.textContent === "Params",
          )!;
          return Math.abs(header.getBoundingClientRect().left - node.getBoundingClientRect().left);
        });
      expect.soft(parameterAlignment, "parameter heading follows the first operation column").toBeLessThanOrEqual(12);
      // The long parameter must fit or have a horizontal scrolling ancestor that can reveal its end.
      const accessible = await fixture
        .getByRole("tree", { name: "Query plan" })
        .getByText(params, { exact: true })
        .evaluate((node) => {
          const end = node.getBoundingClientRect().right;
          for (let p = node.parentElement; p && p.id !== "plan-layout-fixture"; p = p.parentElement) {
            const css = getComputedStyle(p);
            if (/(auto|scroll)/.test(css.overflowX) && p.scrollWidth > p.clientWidth) {
              p.scrollLeft = p.scrollWidth;
              return p.scrollLeft > 0 && node.getBoundingClientRect().right <= p.getBoundingClientRect().right + 1;
            }
          }
          return (
            node.scrollWidth <= node.clientWidth &&
            end <= document.querySelector("#plan-layout-fixture")!.getBoundingClientRect().right + 1
          );
        });
      expect.soft(accessible, "full parameter text remains reachable").toBe(true);
      const propertyReachable = await properties.getByText(property, { exact: true }).evaluate((node) => {
        for (let p = node.parentElement; p && p.id !== "plan-layout-fixture"; p = p.parentElement) {
          if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) {
            p.scrollTop += node.getBoundingClientRect().bottom - p.getBoundingClientRect().bottom;
            const end = node.getBoundingClientRect().bottom;
            const box = p.getBoundingClientRect();
            return end >= box.top && end <= box.bottom + 1;
          }
        }
        return (
          node.getBoundingClientRect().bottom <=
          document.querySelector("#plan-layout-fixture")!.getBoundingClientRect().bottom + 1
        );
      });
      expect.soft(propertyReachable, "full property text remains reachable").toBe(true);
    }
    const tree = fixture.getByRole("tree", { name: "Query plan" });
    const pane = fixture.getByRole("region", { name: "Plan node properties" });
    await tree.focus();
    await page.keyboard.press("Home");
    await expect(pane.getByText(params, { exact: true })).toHaveCount(0);
    await page.keyboard.press("ArrowDown");
    await expect(tree.getByRole("treeitem", { name: new RegExp(operation) })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Tab");
    await expect(pane).toBeFocused();
    const fullParams = pane.getByRole("cell", { name: params, exact: true });
    await expect(fullParams).toHaveCount(1);
    await page.keyboard.press("End");
    await expect
      .poll(async () =>
        fullParams.evaluate((node) => {
          const pane = node.closest('[role="region"]')!;
          const end = node.getBoundingClientRect().bottom;
          const box = pane.getBoundingClientRect();
          return end >= box.top && end <= box.bottom + 1;
        }),
      )
      .toBe(true);
    await fixture.screenshot({ path: `../keyboard-${theme}.png`, animations: "disabled" });
  });
}
