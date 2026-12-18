import { expect, test } from "./fixtures";

for (const theme of ["light", "dark"]) {
  for (const plan of [false, true]) {
    test(`result toolbar keeps actions visible with a long source (${theme}, plan=${plan})`, async ({
      workbench: page,
    }) => {
      const name = "Commerce · " + "production-catalog-".repeat(20);
      await page.evaluate(
        async ({ name, theme, plan }) => {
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
          document.documentElement.dataset.theme = theme;
          const text = "SELECT 1";
          const tab = {
            id: 9901,
            title: "Result fixture",
            path: "toolbar-fixture.sql",
            sourceId: "toolbar-fixture",
            outcome: {
              statement: { from: 0, to: text.length, text },
              error: null,
              result: {
                statement: text,
                columns: [{ name: "value", typeName: "integer" }],
                rows: [["1"]],
                affected: null,
                hasMore: false,
                elapsedMs: 1,
                executionMs: 1,
              },
            },
            page: 0,
            pageSize: 50,
            ...(plan ? { plan: [] } : {}),
          };
          useDatabase.setState({
            sources: [{ id: "toolbar-fixture", name, driver: "postgres", readOnly: true }],
            results: [tab],
            activeResult: tab.id,
            output: [],
          });
          const host = document.createElement("section");
          host.id = "toolbar-fixture";
          host.style.cssText =
            "position:fixed;left:20px;top:100px;width:800px;height:480px;z-index:100;background:var(--bg-app)";
          document.body.append(host);
          createRoot(host).render(createElement(ResultsView));
        },
        { name, theme, plan },
      );
      const fixture = page.locator("#toolbar-fixture");
      const label = fixture.getByText(name, { exact: true });
      await expect(label).toBeVisible();
      await fixture.screenshot({ path: test.info().outputPath("toolbar-wide.png"), animations: "disabled" });
      for (const width of [800, 600, 480]) {
        await fixture.evaluate((host, width) => {
          host.style.width = `${width}px`;
        }, width);
        const layout = await label.evaluate((label) => {
          const toolbar = label.parentElement!;
          const box = toolbar.getBoundingClientRect();
          const source = label.getBoundingClientRect();
          return {
            overflow: toolbar.scrollWidth > toolbar.clientWidth + 1,
            sourceBounded: source.width <= box.width * 0.31,
            sourceClipped: label.scrollWidth > label.clientWidth,
            actionsInside: [...toolbar.querySelectorAll("button")].every((button) => {
              const b = button.getBoundingClientRect();
              return b.left >= box.left && b.right <= box.right + 1 && b.width >= 16;
            }),
          };
        });
        expect(layout, `toolbar at ${width}px`).toEqual({
          overflow: false,
          sourceBounded: true,
          sourceClipped: true,
          actionsInside: true,
        });
      }
      await expect(label).toHaveAttribute("title", name);
      if (!plan) {
        await expect(fixture.getByRole("button", { name: "Export Data", exact: true })).toBeVisible();
        await fixture.getByRole("button", { name: "Export Data", exact: true }).click();
        await expect(page.getByRole("menu")).toBeVisible();
        await page.keyboard.press("Escape");
      }
      await fixture.screenshot({ path: `../toolbar-${theme}-${plan ? "plan" : "result"}.png`, animations: "disabled" });
    });
  }
}
