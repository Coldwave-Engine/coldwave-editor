import { expect, test } from "./fixtures";

// A folder that is not a game. "Show every tool of the editor underneath" (Settings, the engine's
// page) starts the tools Coldwave leaves out. This holds that such a folder then also draws the
// chrome that reaches them, and that without the setting it stays the plain editor. The setting is
// read when Coldwave starts, so the page starts with it in storage, as it does after the person
// ticked the box and started again (the box itself is held in engineSettings.spec.ts).

const PORT = Number(process.env.OPENIDEA_E2E_PORT ?? 1450);

test("without the setting, a folder that is not a game is the plain editor", async ({ workbench: page }) => {
  await expect(page.locator('[data-stripe-button="project"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "More Tool Windows", exact: true })).toHaveCount(0);
  await expect(page.locator("header").first().getByRole("button", { name: "Run", exact: true })).toHaveCount(0);
  // The Vim item is the mode's name while those keys are on, and nothing while they are off.
  await expect(page.locator("footer")).toBeVisible();
  await expect(page.locator("footer").getByRole("button", { name: "Vim", exact: true })).toHaveCount(0);
});

/** The kit's ink `name` as the page computes it, in the form a computed colour is read in. */
const ink = (page: import("@playwright/test").Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);

test.describe("with every tool asked for", () => {
  test.use({
    storageState: {
      cookies: [],
      origins: [
        { origin: `http://localhost:${PORT}`, localStorage: [{ name: "coldwave.features.everyTool", value: "1" }] },
      ],
    },
  });

  test("the toolbar has its run controls, and the tools the setting starts are reached from the strip", async ({
    workbench: page,
  }) => {
    await expect(page.locator('[data-stripe-button="project"]')).toBeVisible();
    await expect(page.locator("header").first().getByRole("button", { name: "Run", exact: true })).toBeVisible();
    // The strip's "more" lists the windows without a button of their own; a tool Coldwave does
    // not start is among them, and opens.
    await page.getByRole("button", { name: "More Tool Windows", exact: true }).click();
    await page.getByRole("menuitem", { name: "Database", exact: true }).click();
    await expect(page.getByRole("region", { name: "Database", exact: true })).toBeVisible();
  });

  test("what it draws is in the kit's ink: Run and Debug are not green, Accounts is not the first ink, no Vim with those keys off", async ({
    workbench: page,
  }) => {
    const bar = page.locator("header").first();
    const ink3 = await ink(page, "--ink3");
    const ink4 = await ink(page, "--ink4");
    // Nothing to run yet: both are there and disabled, in the fourth ink, every drawn stroke
    // and filled outline of their pictures in that colour and nothing in another.
    for (const name of ["Run", "Debug"]) {
      const button = bar.getByRole("button", { name, exact: true });
      await expect(button).toBeDisabled();
      await expect(button).toHaveCSS("color", ink4);
      await expect(button).toHaveCSS("opacity", "1");
      const paints = await button.evaluate((el) => {
        const seen = new Set<string>();
        for (const shape of el.querySelectorAll<SVGElement>("svg path")) {
          if (getComputedStyle(shape).display === "none" || shape.closest("g")?.getClientRects().length === 0) continue;
          const style = getComputedStyle(shape);
          for (const paint of [style.fill, style.stroke])
            if (paint !== "none" && paint !== "rgba(0, 0, 0, 0)" && paint !== "transparent") seen.add(paint);
        }
        return [...seen];
      });
      expect(paints, name).toEqual([ink4]);
    }
    // The rule for a button that can be pressed is the third ink, over upstream's green for Run.
    const pressable = await bar.getByRole("button", { name: "Run", exact: true }).evaluate((el) => {
      const button = el as HTMLButtonElement;
      // The colour is read where it ends, not on its way there.
      button.style.transition = "none";
      button.disabled = false;
      const colour = getComputedStyle(button).color;
      button.disabled = true;
      button.style.transition = "";
      return colour;
    });
    expect(pressable).toBe(ink3);
    const accounts = page.locator("footer").getByText("Accounts", { exact: true });
    await expect(accounts).toBeVisible();
    await expect(accounts).toHaveCSS("color", ink3);
    await expect(page.locator("footer").getByRole("button", { name: "Vim", exact: true })).toHaveCount(0);
  });

  test("with those keys on, the status bar names the mode; off again, the item is gone", async ({
    workbench: page,
  }) => {
    const item = page.locator("footer").getByRole("button", { name: "NORMAL", exact: true });
    await expect(page.locator("footer")).toBeVisible();
    await expect(item).toHaveCount(0);
    const keys = (on: boolean) =>
      page.evaluate(async (enabled) => {
        const path = "/src/features/vim/settings.ts";
        const { setVimEnabled } = await import(/* @vite-ignore */ path);
        setVimEnabled(enabled);
      }, on);
    await keys(true);
    await expect(item).toBeVisible();
    await keys(false);
    await expect(item).toHaveCount(0);
  });
});
