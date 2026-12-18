/**
 * A game being opened (home.html, frame w5): the engine catches up behind the editor, and a
 * stage of that is named in the transport only while it lasts. HOME_SHOTS names a folder for
 * the stills.
 */
import { expect, stubDesktop, test } from "./fixtures";
import { theme } from "./homeFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.HOME_SHOTS;

test("a check that takes long is named in the transport while it lasts", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The engine's check is not answered until asked for here.
  await page.evaluate(() => {
    const check = window.__ipc.handlers.engine_check!;
    const held = new Promise<void>((resolve) => {
      (window as unknown as { __answerCheck: () => void }).__answerCheck = resolve;
    });
    window.__ipc.handlers.engine_check = async (args) => {
      await held;
      return check(args);
    };
  });
  await detectStudioProject(page);
  // What is being read, as the engine counts it, in the code's letters where the test's line stands.
  const slot = page.getByTestId("studio-surface").getByRole("group", { name: "The game's test" });
  await expect(slot).toHaveText("Checking 1 scene · 1 script");
  // Loop is on, as the frame draws it (home w5): pressed, and dim while the game loads.
  await expect(page.getByTestId("studio-loop")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-loop")).toBeDisabled();
  const line = slot.getByText("Checking 1 scene · 1 script");
  expect(
    await line.evaluate((el) => {
      const style = getComputedStyle(el);
      return [/mono/i.test(style.fontFamily), style.fontSize];
    }),
  ).toEqual([true, "11px"]);
  // It ends 10 px before the line that stands before Record (home.html: 942 against 952).
  const record = (await page.getByRole("button", { name: /Record this run/ }).boundingBox())!;
  const said = (await line.boundingBox())!;
  expect(Math.round(record.x - (said.x + said.width))).toBe(21);
  if (SHOTS)
    for (const mode of ["dark", "light"] as const) {
      await theme(page, mode);
      await page.screenshot({ path: `${SHOTS}/home-w5-${mode}.png`, animations: "disabled" });
    }
  // Answered, the line is the test's again.
  await page.evaluate(() => (window as unknown as { __answerCheck: () => void }).__answerCheck());
  await expect(slot).not.toContainText("Checking");
  await expect(slot).toContainText("The run is the test, and it passes");
});
