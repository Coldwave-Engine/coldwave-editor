import { expect, test } from "./fixtures";

for (const theme of ["light", "dark"]) {
  test(`read-only JSON uses the real worker and preserves Raw (${theme})`, async ({ workbench: page }) => {
    const entry = '{"id":900719925474099312345,"id":-0,"amount":1.2300e+30,"label":"Commerce sample"}';
    const raw = " \r\n[" + Array(5000).fill(entry).join(",") + "]\t";
    await page.evaluate(
      async ({ raw, theme }) => {
        const reactPath = "/@id/react";
        const domPath = "/@id/react-dom/client";
        const viewPath = "/src/features/database/JsonValueEditor.tsx";
        const react = await import(reactPath);
        const dom = await import(domPath);
        const { createElement } = react.default ?? react;
        const { createRoot } = dom.default ?? dom;
        const { JsonValueWindow } = await import(viewPath);
        document.documentElement.dataset.theme = theme;
        const host = document.createElement("div");
        host.id = "json-preview-fixture";
        document.body.append(host);
        createRoot(host).render(
          createElement(JsonValueWindow, {
            title: "Read-only JSON fixture",
            initial: raw,
            readOnly: true,
            validate: true,
            onClose: () => {},
          }),
        );
      },
      { raw, theme },
    );
    const dialog = page.getByRole("dialog", { name: "Read-only JSON fixture" });
    const pretty = dialog.getByRole("button", { name: "Pretty", exact: true });
    await expect(pretty).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("status")).toHaveText("Display only. The stored value is unchanged.");
    const editor = dialog.locator(".cm-content");
    const prettyText = await editor.evaluate(async (node) => {
      const path = "/@id/@codemirror/view";
      const { EditorView } = await import(path);
      return EditorView.findFromDOM(node)!.state.doc.toString();
    });
    expect(prettyText).toContain('"id": 900719925474099312345,\n    "id": -0,');
    expect(prettyText).toContain('"amount": 1.2300e+30');
    expect(prettyText.length).toBeGreaterThan(raw.length);
    // The complete formatted document remains available without thousands of DOM rows.
    expect(await editor.locator(".cm-line").count()).toBeLessThan(200);
    await dialog.screenshot({ path: `../readonly-json-${theme}.png`, animations: "disabled" });
    await dialog.getByRole("button", { name: "Raw", exact: true }).click();
    await expect(pretty).toHaveAttribute("aria-pressed", "false");
    const rawText = await editor.evaluate(async (node) => {
      const path = "/@id/@codemirror/view";
      const { EditorView } = await import(path);
      const view = EditorView.findFromDOM(node)!;
      return { text: view.state.doc.toString(), readOnly: view.state.readOnly };
    });
    expect(rawText).toEqual({ text: raw, readOnly: true });
    await pretty.click();
    await expect(pretty).toHaveAttribute("aria-pressed", "true");
    await editor.click();
    await page.keyboard.press("Meta+f");
    await expect(dialog.locator(".cm-search")).toBeVisible();
    await page.keyboard.press("Escape");
  });
}
