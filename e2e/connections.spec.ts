/**
 * Settings › Connections (Gen frame 6) at 1442 by 862, with the local stub only: the stub's row,
 * what it makes, how it reaches the editor, "Try it" answering a fixture file by seed at no cost;
 * and an MCP server on this computer asked what it offers before it is added. Where the
 * connections are kept is said at the page's foot.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConnections } from "./connectionsFixture";

const SHOTS = process.env.GEN_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function openConnections(page: Page) {
  await stubDesktop(page);
  await stubConnections(page);
  await page.evaluate(async () => {
    const actions = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ actions)).executeAction("file.settings", "connections");
  });
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog.getByTestId("connections")).toBeVisible();
  return dialog;
}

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
}

test("Connections lists the stub with what it makes and how it reaches the editor, and Try it answers at no cost", async ({
  workbench: page,
}) => {
  const dialog = await openConnections(page);
  await expect(dialog.getByRole("treeitem", { name: "Connections", exact: true })).toBeVisible();
  const stub = dialog.locator('[data-connection="stub"]');
  await expect(stub).toContainText("stub");
  await expect(stub).toContainText("sheets, pictures, sounds");
  await expect(stub).toContainText("this editor's own, from files kept for it");
  await expect(stub).toContainText("stub · no cost");
  await stub.getByRole("button", { name: "Try it" }).click();
  await expect(stub.getByRole("status")).toHaveText("spitter-1.png · seed 0 · stub · no cost");
  await stub.getByRole("button", { name: "Try it" }).click();
  await expect(stub.getByRole("status")).toHaveText("spitter-2.png · seed 1 · stub · no cost");
  expect((await ipcCalls(page, "connection_try")).map((a) => [a.kind, a.seed])).toEqual([
    ["sheets", 0],
    ["sheets", 1],
  ]);
  await expect(dialog.getByTestId("connections-file")).toHaveText(
    "/Users/someone/Library/Application Support/coldwave/connections.toml · no key is ever kept here",
  );
  await shots(page, "g6-connections");
});

test("an MCP server on this computer is asked what it offers before it is added", async ({ workbench: page }) => {
  const dialog = await openConnections(page);
  await dialog.getByRole("button", { name: "Add an MCP server" }).click();
  const form = dialog.getByRole("group", { name: "Add an MCP server" });
  await form.getByLabel("Name").fill("pose-sheets");
  await form.getByLabel("Command").fill("node e2e/fixtures/stub-mcp.mjs");
  await expect(form.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await form.getByRole("button", { name: "Ask what it offers" }).click();
  await expect(form.getByRole("status")).toHaveText("It offers make_sheet, make_lods");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  const added = dialog.locator('[data-connection="mcp:pose-sheets"]');
  await expect(added).toContainText("make_sheet, make_lods");
  await expect(added).toContainText("an MCP server you added");
  expect((await ipcCalls(page, "connection_mcp_tools")).length).toBe(1);
  expect(await ipcCalls(page, "connection_mcp_add")).toEqual([
    expect.objectContaining({ name: "pose-sheets", command: "node", args: ["e2e/fixtures/stub-mcp.mjs"] }),
  ]);
  // A command that is no MCP server: its words, and nothing added.
  await dialog.getByRole("button", { name: "Add an MCP server" }).click();
  await form.getByLabel("Command").fill("node -e 0");
  await form.getByRole("button", { name: "Ask what it offers" }).click();
  await expect(form.getByRole("alert")).toContainText("did not answer as an MCP server");
  await shots(page, "g6-add");
});

test("the real-service switch is off: its words say what would leave and to whom, every service row is off and asking one sends nothing", async ({
  workbench: page,
}) => {
  const dialog = await openConnections(page);
  const real = dialog.getByTestId("connections-real");
  await expect(real.getByRole("checkbox", { name: "Real services" })).not.toBeChecked();
  await expect(real).toContainText("Nothing is sent until you turn this on.");
  await expect(real).toContainText(
    "an ask sends its words and the Like picture shown with it, to the service you choose, at the price that service states",
  );
  await expect(dialog.getByTestId("connections-spent")).toHaveText("This game has spent 0.00 through services.");
  for (const name of ["fal", "OpenRouter", "Meshy"]) {
    const row = dialog.locator(`[data-connection="service:${name}"]`);
    await expect(row).toHaveAttribute("data-off", "");
    await expect(row).toContainText(`${name}off`);
    await expect(row).toContainText("every time");
    // Its mark beside its name, not its first letter.
    await expect(row.locator("svg path").first()).toBeAttached();
    // Why it is off is the same for every service: said once under them, not on each row.
    await expect(row.getByTestId("connection-off")).toHaveCount(0);
  }
  await expect(dialog.getByTestId("services-off")).toHaveText(
    "Off: the real-service switch is off, and nothing is sent until the owner turns it on.",
  );
  const blender = dialog.locator('[data-connection="blender"]');
  await expect(blender).toHaveAttribute("data-off", "");
  await expect(blender).toContainText("every time");
  await expect(blender.getByTestId("connection-off")).toContainText("Blender asks every time");
  await shots(page, "g6-real-off");
  // Asked anyway, a service refuses in words.
  const fal = dialog.locator('[data-connection="service:fal"]');
  await fal.getByRole("button", { name: "Ask" }).click();
  await expect(fal.getByTestId("connection-off")).toHaveText(
    "Off: the real-service switch is off, and nothing is sent until the owner turns it on.",
  );
  // Turned on by the owner, still nothing is sent: this version has no client.
  await real.getByRole("checkbox", { name: "Real services" }).click();
  await expect(real.getByRole("checkbox", { name: "Real services" })).toBeChecked();
  await expect(fal).toHaveAttribute("data-off", "");
  await fal.getByRole("button", { name: "Ask" }).click();
  await expect(fal.getByTestId("connection-off")).toHaveText(
    "No client for fal is built in this version of the editor: nothing is sent.",
  );
  const calls = await page.evaluate(() => (window as unknown as { __real: unknown[] }).__real);
  expect(calls).toEqual([
    { cmd: "connection_real_ask", name: "fal" },
    { cmd: "connections_real", on: true },
    { cmd: "connection_real_ask", name: "fal" },
  ]);
});
