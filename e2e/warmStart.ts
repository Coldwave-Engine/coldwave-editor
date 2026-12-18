/**
 * Before the first test of a run: one page is loaded and one stubbed game opened, with a long
 * wait of its own. The dev server compiles a module the first time it is asked for it, and a
 * page asks for about 3,000 of them; on a server that has just started that took 7 s for one
 * page and far longer under load, all of it charged to the first tests' 30 s. Paid here, once,
 * it is charged to no test. A test's own waits are not lengthened anywhere.
 *
 * It also holds a run to its own server: playwright.config.ts does not reuse a server it
 * finds on the port (it may be another checkout's), so the run stops before this file is
 * reached when the port is taken.
 */
import { chromium, type FullConfig } from "@playwright/test";
import { stubDesktop } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const LONG = 240_000;

export default async function warmStart(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) return;
  const started = Date.now();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ baseURL });
    page.setDefaultTimeout(LONG);
    await page.goto("/", { timeout: LONG });
    await page.getByRole("tree", { name: "Project" }).waitFor({ timeout: LONG });
    // The game's own modules are asked for only when a game opens.
    await stubDesktop(page);
    await stubStudioEngine(page);
    await detectStudioProject(page);
    await page.getByRole("img", { name: "The game", exact: true }).waitFor({ timeout: LONG });
  } finally {
    await browser.close();
  }
  console.log(`warm start: the server has compiled a page and a game's start, ${Date.now() - started} ms`);
}
