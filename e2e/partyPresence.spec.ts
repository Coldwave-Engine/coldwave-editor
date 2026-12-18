/**
 * Party in the title bar: each agent and person in the party a chip in their colour; working,
 * waiting for you, followed. Pressing an agent's chip follows it: the bar says so, its lane's eye
 * is open, the picture goes where its hand is; Esc stops. A new write pulses its thing's outline.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubConversation, stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');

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

test.use({ viewport: { width: 1442, height: 862 } });

test("Party in the title bar: a chip a hand in its colour, follow by pressing it, Esc stops", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubHands(
    page,
    [
      { hand: 1, who: "You", kind: "person", tag: null },
      // The editor's conversation joined by the name the editor gave it (frost mcp --who).
      { hand: 2, who: "Frost", kind: "agent", tag: "t1" },
      { hand: 3, who: "Finch", kind: "agent", tag: null },
    ],
    [
      { hand: 2, what: "world.set", name: "platform", line: null, step: 300, n: 3 },
      { hand: 2, what: "world.set", name: "walker", line: null, step: 504, n: 6 },
      { hand: 3, what: "script.reload", name: "demo.luau", line: 14, step: 384, n: 4 },
    ],
    { hand: 2, step: 504, what: "game.step", n: 5 },
  );
  await stubConversation(page, {
    id: "t1",
    asked: "Keep the walker inside, and make the platform something the player can push.",
    status: "running",
    steps: [{ title: "Giving walker a moving body", status: "running", at: "demo.toml" }],
  });
  const party = page.getByRole("banner").getByRole("group", { name: "Party" });
  const frost = party.getByRole("button", { name: "Follow Frost" });
  await expect(frost).toBeVisible();
  // Two names that begin alike are told apart by their second letter.
  await expect(frost).toHaveText("Fr");
  await expect(party.getByRole("button", { name: "Follow Finch" })).toHaveText("Fi");
  await expect(frost).toHaveAttribute("data-state", "working");
  await expect(frost).toHaveAttribute("data-tone", "blu");
  await expect(party.getByRole("button", { name: "Follow Finch" })).toHaveAttribute("data-tone", "ag2");
  // The person here is not a chip: the bar names the others.
  await expect(party.getByRole("button", { name: /You/ })).toHaveCount(0);
  await expect(frost).toHaveAttribute("title", /Frost · Working · Keep the walker inside/);
  await shots(page, "party-presence");

  // Follow: the bar says so, the lane's eye is open, and Esc stops it.
  await frost.click();
  await expect(party.getByRole("button", { name: "Stop following Frost" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("party-following")).toHaveText(/Following Frost\s*Esc/);
  const lane = page.getByRole("group", { name: "Frost's changes" });
  await expect(lane.getByRole("button", { name: /Follow Frost|Stop following Frost/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await shots(page, "party-following");
  await page.locator("body").press("Escape");
  await expect(page.getByTestId("party-following")).toHaveCount(0);
  await expect(party.getByRole("button", { name: "Follow Frost" })).toHaveAttribute("aria-pressed", "false");

  // A new write of its hand pulses its thing's outline once (a new element, so the ring plays).
  const on = page.locator('[data-stage] [data-hand-on="e8.0"]');
  await expect(on).toHaveAttribute("data-mark", "now");
  expect(await on.evaluate((el) => getComputedStyle(el).animationName)).not.toBe("none");
});

test("Party's copies are alive: the name in its hand's colour, working, and when its last change came in", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubHands(page, [
    { hand: 1, who: "You", kind: "person", tag: null },
    { hand: 2, who: "Claude", kind: "agent", tag: "t1" },
  ]);
  await stubConversation(page, { id: "t1", asked: "A bat that swoops at the hero", status: "running", steps: [] });
  await page.evaluate(async () => {
    const copy = (n: number) => ({
      landing: 3,
      keeps: true,
      queued: [],
      copies: [
        {
          copy: "bat",
          hand: 2,
          who: "Claude",
          about: "A bat that swoops at the hero",
          state: "live",
          step: 131,
          behind: 0,
          busy: false,
          files: [{ path: "level.toml", line: 40, added: 12, removed: 0 }],
          says: ["bat.Transform.y"],
          test: null,
          base: { landing: 3, step: 0 },
          last_change: { what: "world.set", name: "bat", step: 131, n },
        },
      ],
    });
    const h = window.__ipc.handlers;
    let n = 7;
    h.engine_copies = () => copy(n);
    h.engine_copy_landed = () => ({ landing: 3, entries: [] });
    (window as unknown as { nextWrite: () => void }).nextWrite = () => {
      n += 1;
    };
    const party = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ party)).showParty();
  });
  const card = page.getByRole("group", { name: "The copy of Claude" });
  await expect(card).toHaveAttribute("data-tone", "blu");
  await expect(card).toHaveAttribute("data-working", "true");
  const live = card.getByTestId("copy-live");
  // The change it had when the editor began to look has no time: only "working".
  await expect(live).toHaveText("working");
  await page.evaluate(() => (window as unknown as { nextWrite: () => void }).nextWrite());
  await expect(live).toHaveText(/^working · changed \d+ s ago$/);
  await shots(page, "party-copies-alive");
});
