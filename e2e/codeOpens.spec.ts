/**
 * Code opens on the game's script only when nothing was asked for: a file a person asked to
 * open as Code was shown is the one in front however long it takes to come (codeOpens.ts).
 */
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

test("a file asked for as Code is shown comes in front, and the script does not open over it while it is on its way", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  // The scene's text takes its time to be read, as on a busy machine: until the test lets it come.
  await page.evaluate(async () => {
    const backend = "/src/editor/core/backend.ts";
    const docs = (await import(/* @vite-ignore */ backend)).docBackend() as {
      open(path: string): Promise<unknown>;
    };
    const open = docs.open.bind(docs);
    const held = new Promise<void>((come) => Object.assign(window, { __sceneComes: come }));
    docs.open = async (path) => {
      if (path.endsWith("demo.toml")) await held;
      return open(path);
    };
  });
  // A place a card names (the Profiler's line, find anything's ↵): Code is shown and the file asked for.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.openLine", "demo.toml:5");
  });
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  // Well past the moment Code would open the script by itself, the asked file still on its way.
  await page.waitForTimeout(1000);
  await page.evaluate(() => (window as unknown as { __sceneComes: () => void }).__sceneComes());
  const editors = page.locator("[data-editor-area]");
  await expect(editors.getByRole("tab", { name: "demo.toml", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(editors.getByRole("textbox", { name: "Editor for /dev/acme-api/demo.toml" })).toBeVisible();
  // The script was not opened beside it either: a file is open.
  await expect(editors.getByRole("tab", { name: "demo.luau", exact: true })).toHaveCount(0);
});
