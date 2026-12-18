import type { Page } from "@playwright/test";
import { expect, ipcCalls, openFromTree, stubDesktop, test } from "./fixtures";

async function crewAccountFixture(page: Page) {
  await openFromTree(page, "README.md");
  await stubDesktop(page);
  await page.evaluate(async () => {
    const pluginsPath = "/src/features/plugins/store.ts";
    const { usePlugins } = await import(/* @vite-ignore */ pluginsPath);
    usePlugins.setState({ plugins: [] });
    let signedIn = true;
    const status = () => ({
      state: signedIn ? "ready" : "signed-out",
      account: signedIn ? "fixture-user" : null,
    });
    for (const name of [
      "crew_layout",
      "crew_focus",
      "crew_close",
      "crew_reload",
      "crew_sign_in",
      "crew_theme",
      "crew_account_controls",
    ])
      window.__ipc.handlers[name] = () => null;
    window.__ipc.handlers.crew_server = () => "https://crew.example.test";
    window.__ipc.handlers.crew_open = status;
    window.__ipc.handlers.crew_status = status;
    window.__ipc.handlers.crew_sign_out = () => {
      signedIn = false;
      return null;
    };
  });
  await page
    .getByRole("toolbar", { name: "Tool windows", exact: true })
    .getByRole("button", { name: "Crew", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "fixture-user · Accounts", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Crew", exact: true })).toHaveAttribute("aria-selected", "true");
}

test("Crew account is listed and opening Accounts preserves the active editor", async ({ workbench: page }) => {
  await crewAccountFixture(page);
  const readme = page.getByRole("tab", { name: "README.md", exact: true });
  await readme.click();
  const opens = await ipcCalls(page, "crew_open");
  const trigger = page.getByRole("button", { name: "fixture-user · Accounts", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Accounts", exact: true });
  await expect(dialog).toBeVisible();
  const crew = dialog.getByRole("region", { name: "Crew connection", exact: true });
  await expect(crew).toContainText("Connected");
  await expect(crew).toContainText("fixture-user");
  await expect(readme).toHaveAttribute("aria-selected", "true");
  expect(await ipcCalls(page, "crew_open")).toEqual(opens);
  expect(await ipcCalls(page, "crew_sign_in")).toHaveLength(0);
  await page.screenshot({ path: "target/crew-account-verification/accounts-fixture.png", animations: "disabled" });

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect(dialog).toBeVisible();
  await readme.click();
  await expect(dialog).toHaveCount(0);
  await expect(readme).toHaveAttribute("aria-selected", "true");
  expect(await ipcCalls(page, "crew_open")).toEqual(opens);
});

test("an explicit Crew account destination activates the existing tab and navigates once", async ({
  workbench: page,
}) => {
  await crewAccountFixture(page);
  await page.getByRole("tab", { name: "README.md", exact: true }).click();
  const opens = await ipcCalls(page, "crew_open");
  await page.getByRole("button", { name: "fixture-user · Accounts", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Accounts", exact: true });
  for (const name of ["My devices", "Connected clients", "Personal settings", "Theme", "Sign out of Crew"])
    await expect(dialog.getByRole("button", { name, exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "My devices", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const crew = page.getByRole("tab", { name: "Crew", exact: true });
  await expect(crew).toHaveCount(1);
  await expect(crew).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => (await ipcCalls(page, "crew_open")).length).toBe(opens.length + 1);
  expect((await ipcCalls(page, "crew_open")).at(-1)).toMatchObject({ path: "/devices" });
});

test("explicit stubbed Crew sign-out updates Accounts without sending or reopening the surface", async ({
  workbench: page,
}) => {
  await crewAccountFixture(page);
  const readme = page.getByRole("tab", { name: "README.md", exact: true });
  await readme.click();
  const opens = await ipcCalls(page, "crew_open");
  await page.getByRole("button", { name: "fixture-user · Accounts", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Accounts", exact: true })
    .getByRole("button", { name: "Sign out of Crew", exact: true })
    .click();
  await expect.poll(async () => (await ipcCalls(page, "crew_sign_out")).length).toBe(1);
  const trigger = page.getByRole("button", { name: "Accounts · Accounts", exact: true });
  await expect(trigger).toBeVisible();
  await expect(page.getByRole("button", { name: "fixture-user · Accounts", exact: true })).toHaveCount(0);
  await expect(readme).toHaveAttribute("aria-selected", "true");
  expect(await ipcCalls(page, "crew_open")).toEqual(opens);
  expect(await ipcCalls(page, "crew_sign_in")).toHaveLength(0);

  if ((await page.getByRole("dialog", { name: "Accounts", exact: true }).count()) === 0) await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Accounts", exact: true });
  await expect(dialog.getByRole("region", { name: "Crew connection", exact: true })).toContainText("Signed out");
  await expect(dialog.getByRole("button", { name: "Sign out of Crew", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Open Crew", exact: true })).toBeVisible();
  expect(await ipcCalls(page, "plugin_run_command")).toHaveLength(0);
});
