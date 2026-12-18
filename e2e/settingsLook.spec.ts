/**
 * Settings has one quiet look over all its pages, upstream's and ours: its filled buttons (OK)
 * are the kit's ink, Add Server (plain since upstream's v0.1.53) is not, and a picked tab is a grey
 * pill, never red, while links keep their colour; a group's page lists its pages from the edge its words start at; and each connection
 * has its mark on a tile beside its name. With SETTINGS_SHOTS set, pictures of the
 * three pages, dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubConnections } from "./connectionsFixture";

const SHOTS = process.env.SETTINGS_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme: "dark" });
  });
}

/** What a kit token paints as, the way the browser says a colour. */
function token(page: Page, name: string) {
  return page.evaluate((name) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);
}

const paint = (el: Locator, what: "color" | "backgroundColor") =>
  el.evaluate((node, what) => getComputedStyle(node)[what], what);

test("Settings: OK in ink, Add Server plain, a grey picked tab, links in their colour; group pages aligned; a mark for each connection", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubConnections(page);
  await page.evaluate(async () => {
    const actions = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ actions)).executeAction("file.settings", "connections");
  });
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog.getByTestId("connections")).toBeVisible();

  // OK is the kit's filled button: ink, not the accent's red.
  const ok = dialog.getByRole("button", { name: "OK", exact: true });
  expect(await paint(ok, "backgroundColor")).toBe(await token(page, "--ink"));

  // Each service carries its own mark on a tile beside its name, hidden from a reader.
  const tile = dialog.locator('[data-connection="service:fal"] > [aria-hidden="true"]');
  await expect(tile.locator("svg path").first()).toBeAttached();
  const [mark, beside] = [
    (await tile.boundingBox())!,
    (await tile.locator("xpath=following-sibling::*[1]").boundingBox())!,
  ];
  expect(beside.x - (mark.x + mark.width)).toBeCloseTo(12, 0);
  expect(mark.y).toBeCloseTo(beside.y, 0);
  await shots(page, "connections");

  // A group's page: its pages listed from the edge its words start at, as links.
  await dialog.getByRole("treeitem", { name: "Build, Execution, Deployment", exact: true }).click();
  const words = dialog.getByText("Configure build tools, run configurations, debugger and deployment.");
  const compiler = dialog.getByRole("button", { name: "Compiler", exact: true });
  await expect(compiler).toBeVisible();
  expect((await compiler.boundingBox())!.x).toBe((await words.boundingBox())!.x);
  expect(await paint(compiler, "color")).toBe(await token(page, "--link"));
  await shots(page, "group");

  // Upstream's MCP page: Add Server… plain, the picked tab a grey pill, nothing filled or bordered in red.
  await page.evaluate(async () => {
    const actions = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ actions)).executeAction("file.settings", "agents.mcpServers");
  });
  // Upstream's v0.1.53 made Add Server… a plain button beside the search: plain, never the accent.
  const add = dialog.getByRole("button", { name: "Add Server…" });
  await expect(add).toBeVisible();
  expect(await paint(add, "backgroundColor")).not.toBe(await token(page, "--accent"));
  expect(await paint(add, "backgroundColor")).not.toBe(await token(page, "--ink"));
  // The pill is the picked tab's slot, the tab's parent.
  const picked = dialog.getByRole("tab", { name: /All Levels/ }).locator("xpath=..");
  expect(await paint(picked, "backgroundColor")).toBe(await token(page, "--s4"));
  const red = await token(page, "--red");
  for (const el of await dialog.locator("button, [role=tab], :has(> [role=tab])").all()) {
    const [fill, edge] = await el.evaluate((node) => [
      getComputedStyle(node).backgroundColor,
      getComputedStyle(node).boxShadow,
    ]);
    expect(fill).not.toBe(red);
    expect(edge).not.toContain(red);
  }
  await shots(page, "mcp");
});
