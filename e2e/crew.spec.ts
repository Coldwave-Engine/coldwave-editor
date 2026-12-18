import { test, expect, stubDesktop, ipcCalls, openFromTree } from "./fixtures";

async function crewFixture(page: import("@playwright/test").Page) {
  await stubDesktop(page);
  await page.evaluate(() => {
    for (const name of ["crew_layout", "crew_focus", "crew_close", "crew_reload", "crew_sign_in", "crew_theme"])
      window.__ipc.handlers[name] = () => null;
    window.__ipc.handlers.crew_server = () => "https://crew.example.test";
    window.__ipc.handlers.crew_open = () => ({ state: "ready", account: "test-user" });
    window.__ipc.handlers.crew_status = () => ({ state: "ready", account: "test-user" });
  });
}
test("Crew stripe activates one editor tab without opening a panel or reloading", async ({ workbench: page }) => {
  await openFromTree(page, "README.md");
  await crewFixture(page);
  const stripe = page.getByRole("toolbar", { name: "Tool windows", exact: true });
  await stripe.getByRole("button", { name: "Crew", exact: true }).click();
  const crew = page.getByRole("tab", { name: "Crew", exact: true });
  await expect(crew).toHaveCount(1);
  await expect(crew).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "README.md", exact: true }).click();
  await stripe.getByRole("button", { name: "Crew", exact: true }).click();
  await stripe.getByRole("button", { name: "Crew", exact: true }).click();
  await expect(crew).toHaveCount(1);
  await expect(crew).toHaveAttribute("aria-selected", "true");
  expect(await ipcCalls(page, "crew_open")).toHaveLength(1);
  await expect(page.getByRole("textbox", { name: /address/i })).toHaveCount(0);
  await page.screenshot({ path: "target/crew-verification/after.png", animations: "disabled" });
});
test("no server shows the not-connected state without opening, signing in or polling", async ({ workbench: page }) => {
  await crewFixture(page);
  await page.evaluate(() => {
    window.__ipc.handlers.crew_server = () => "";
  });
  await page
    .getByRole("toolbar", { name: "Tool windows", exact: true })
    .getByRole("button", { name: "Crew", exact: true })
    .click();
  await expect(page.getByText("Not connected: set a server in Settings", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Settings", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Not connected: set a server in Settings", { exact: true })).toBeVisible();
  for (const name of ["crew_open", "crew_status", "crew_sign_in", "crew_reload", "crew_chat_request"])
    expect(await ipcCalls(page, name)).toHaveLength(0);
});
test("first sign-in starts once and cancellation permits an explicit retry", async ({ workbench: page }) => {
  await crewFixture(page);
  await page.evaluate(() => {
    window.__ipc.handlers.crew_status = () => ({ state: "signed-out", account: null });
  });
  await page
    .getByRole("toolbar", { name: "Tool windows", exact: true })
    .getByRole("button", { name: "Crew", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect(await ipcCalls(page, "crew_sign_in")).toHaveLength(1);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.poll(async () => (await ipcCalls(page, "crew_sign_in")).length).toBe(2);
});
test("unavailable Crew offers retry without exposing its address", async ({ workbench: page }) => {
  await crewFixture(page);
  await page.evaluate(() => {
    window.__ipc.handlers.crew_status = () => ({ state: "error", account: null });
  });
  await page
    .getByRole("toolbar", { name: "Tool windows", exact: true })
    .getByRole("button", { name: "Crew", exact: true })
    .click();
  await expect(page.getByText("Crew is unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText("crew.example.test", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  expect(await ipcCalls(page, "crew_reload")).toHaveLength(1);
});
