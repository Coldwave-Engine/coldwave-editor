/**
 * The editor's own speed: a playing game's pictures from the channel to the canvas at sixty a
 * second, measured on a fixed recording (two pictures of Embers, 3D at 960 by 540, as the
 * engine r336 makes them fast, `fixtures/studio/embers-frames-r336.json`), and the panel that
 * says where their time goes, opened from the Why? panel.
 *
 * The window's share is held to what this machine can do: its time a picture (made bytes,
 * decoded, painted) to a few times a bare decode of the same picture measured just before on
 * the same page, and the pictures shown to nine in ten of those sent. A run is tried three
 * times and one good run passes: a busy machine slows the reference too, never only the window.
 */
import { fileURLToPath } from "node:url";
import { expect, stubDesktop, test as plain } from "./fixtures";
import { fault, playRecording, type Run } from "./recordedPlay";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

// The editor's one count, put in the page before React as the app puts it in every page.
const COUNT = fileURLToPath(new URL("../src-tauri/src/measure_probe.js", import.meta.url));
const test = plain.extend({
  page: async ({ page }, provide) => {
    await page.addInitScript({ path: COUNT });
    await provide(page);
  },
});

test.setTimeout(90_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

test("a playing game's pictures reach the canvas at sixty a second, and the editor's own speed says where their time goes", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__studio.playing)).toBe(true);

  const faults: string[] = [];
  let held: Run | null = null;
  for (let run = 0; run < 3 && !held; run++) {
    const measured = await playRecording(page, 3);
    const why = fault(measured);
    if (why) faults.push(why);
    else held = measured;
  }
  expect(held, faults.join("; ")).not.toBeNull();
  // Every part of the window's side was timed, and the engine's own parts came with the pictures.
  for (const stage of ["draw", "read", "encode", "text", "sent", "bytes", "decode", "paint"])
    expect(held!.stages[stage], stage).toBeDefined();

  // The editor's own speed, from the Why? panel: each part on its side of the window's edge.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.pace.show");
  });
  const pace = page.getByRole("region", { name: "Where a picture's time goes" });
  await pace.getByRole("button", { name: "The editor's own speed" }).click();
  const panel = page.getByRole("region", { name: "The editor's own speed" });
  await playRecording(page, 2);
  // What the editor itself does a second (SelfPanel.tsx): the pictures that came and were drawn,
  // and the calls to its backend, which the stubbed backend answers through the same door.
  await expect(panel.getByTestId("studio-self-pictures")).toContainText(/pictures drawn a second\s*of \d/);
  await expect(panel.getByTestId("studio-self-calls")).toContainText("calls a second");
  await expect(panel.getByRole("region", { name: "Calls" })).toContainText("Top callers");
  await expect(page.getByRole("button", { name: "Profiler", exact: true })).toHaveAttribute("data-on", "true");
  if (SHOTS) {
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.screenshot({ path: `${SHOTS}/self-speed-${theme}.png`, animations: "disabled" });
    }
  }
  await panel.getByRole("button", { name: "Close The editor's own speed" }).click();
  await expect(panel).toBeHidden();
});
