import { expect, test } from "./fixtures";

test("configures a ClickHouse HTTP source and keeps transaction controls unavailable", async ({
  workbench: page,
}, info) => {
  await page.evaluate(async () => {
    const storePath = "/src/features/database/store.ts";
    const bindingsPath = "/src/bindings.ts";
    const { useDatabase } = await import(storePath);
    const { commands } = await import(bindingsPath);
    commands.dbTest = async (source: unknown) => {
      document.documentElement.dataset.testedSource = JSON.stringify(source);
      return { status: "ok", data: "ClickHouse" };
    };
    useDatabase.setState({ dialog: { kind: "source", source: null } });
  });
  const dialog = page.getByRole("dialog", { name: "New Data Source", exact: true });
  await dialog.getByRole("button", { name: "Data source type", exact: true }).click();
  await page.getByRole("option", { name: "ClickHouse", exact: true }).click();
  await expect(page.getByRole("listbox", { name: "Data source type", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Data source type", exact: true })).toHaveText("ClickHouse");
  await expect(dialog.locator("#db-port")).toHaveValue("8123");
  await expect(dialog.locator("#db-user")).toHaveValue("default");
  await expect(dialog.locator("#db-database")).toHaveValue("default");
  await expect(dialog.locator("#db-url")).toHaveValue("http://localhost:8123/default");
  await dialog.locator("#db-url").fill("https://reader@db.example:8443/analytics");
  await expect(dialog.locator("#db-host")).toHaveValue("db.example");
  await expect(dialog.locator("#db-port")).toHaveValue("8443");
  await expect(dialog.locator("#db-user")).toHaveValue("reader");
  await expect(dialog.locator("#db-database")).toHaveValue("analytics");
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  await expect(dialog.locator('#db-property-names option[value="http_read_timeout"]')).toHaveCount(1);
  await dialog.getByRole("button", { name: "Add Property", exact: true }).click();
  await dialog.getByLabel("Property name").fill("http_read_timeout");
  await dialog.getByLabel("Property value").fill("900");
  await dialog.getByRole("button", { name: "Test Connection", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Succeeded: ClickHouse");
  expect(await page.evaluate(() => JSON.parse(document.documentElement.dataset.testedSource!))).toMatchObject({
    driver: "clickhouse",
    host: "db.example",
    port: 8443,
    user: "reader",
    database: "analytics",
    ssl: "verifyFull",
    properties: [{ name: "http_read_timeout", value: "900" }],
  });
  await dialog.screenshot({ path: info.outputPath("clickhouse-source.png") });
  await dialog.getByRole("tab", { name: "Options", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Transaction control", exact: true })).toBeDisabled();
});

test("keeps the pressed source under the pointer through subsequent frames", async ({ workbench: page }) => {
  await page.evaluate(async () => {
    const path = "/src/features/database/store.ts";
    const { useDatabase } = await import(path);
    useDatabase.setState({ dialog: { kind: "source", source: null } });
  });
  const dialog = page.getByRole("dialog", { name: "New Data Source", exact: true });
  const trigger = dialog.getByRole("button", { name: "Data source type", exact: true });
  await trigger.click();
  const list = page.getByRole("listbox", { name: "Data source type", exact: true });
  const option = list.getByRole("option", { name: "ClickHouse", exact: true });
  await option.hover();
  const box = (await option.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const top = await list.evaluate((el) => el.scrollTop);
  await page.mouse.down();
  // Exercise pending scroll reconciliation while the button is held, without a timed sleep.
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  expect(await list.evaluate((el) => el.scrollTop)).toBe(top);
  await page.mouse.up();
  await expect(list).toHaveCount(0);
  await expect(trigger).toHaveText("ClickHouse");
  await expect(dialog.locator("#db-port")).toHaveValue("8123");
});

test("reveals keyboard destinations after pointer use and accepts a scrolled source", async ({ workbench: page }) => {
  await page.evaluate(async () => {
    const path = "/src/features/database/store.ts";
    const { useDatabase } = await import(path);
    useDatabase.setState({ dialog: { kind: "source", source: null } });
  });
  const dialog = page.getByRole("dialog", { name: "New Data Source", exact: true });
  const trigger = dialog.getByRole("button", { name: "Data source type", exact: true });
  await trigger.click();
  const list = page.getByRole("listbox", { name: "Data source type", exact: true });
  await list.getByRole("option", { name: "ClickHouse", exact: true }).hover();
  await page.keyboard.press("End");
  const last = list.getByRole("option", { name: "YugabyteDB", exact: true });
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() =>
      last.evaluate((el) => {
        const row = el.getBoundingClientRect();
        const viewport = el.closest('[role="listbox"]')!.getBoundingClientRect();
        return row.top >= viewport.top && row.bottom <= viewport.bottom;
      }),
    )
    .toBe(true);
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(trigger).toHaveText("YugabyteDB");
  await trigger.click();
  await list.getByRole("option", { name: "ClickHouse", exact: true }).click();
  await expect(list).toHaveCount(0);
  await expect(trigger).toHaveText("ClickHouse");
  await expect(dialog.locator("#db-port")).toHaveValue("8123");
});
