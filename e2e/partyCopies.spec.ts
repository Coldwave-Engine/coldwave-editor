/**
 * Party, slice 2: each agent's copy, in your game and side by side. In One game, the things a
 * copy's change is about are dashed in its agent's colour, "Codex · platform · in its copy",
 * and say "needs you" while its agent waits for you. In Each one's copy, each copy's place has
 * its agent's colour round it (breathing while it works, amber while it waits), and its tag
 * opens its conversation.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubConversation, stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const DRAWN = readFileSync(join(here, "fixtures/studio/make/seen/2-0.png.b64"), "utf8").trim();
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

const copy = (name: string, hand: number, who: string, about: string, says: string[], step: number) => ({
  copy: name,
  hand,
  who,
  about,
  state: "live",
  step,
  behind: 0,
  busy: false,
  files: [{ path: "demo.toml", line: 12, added: 3, removed: 1 }],
  says,
  test: null,
  base: { landing: 2, step: 0 },
  last_change: { what: "world.set", name: says[0]!.split(".")[0], step, n: 4 },
});

test.use({ viewport: { width: 1442, height: 862 } });

test("each agent's copy: dashed on its things in your game, needs you said there, and alive side by side", async ({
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
    { hand: 3, who: "Codex", kind: "agent", tag: "t2" },
  ]);
  await stubConversation(page, { id: "t1", asked: "Keep the walker inside", status: "running", steps: [] });
  await page.evaluate(
    async ({ drawn, copies }) => {
      const path = "/src/features/agents/store.ts";
      const store = await import(/* @vite-ignore */ path);
      const { tasks, entries } = store.useAgents.getState();
      const t1 = tasks.get("t1");
      const t2 = { ...t1, id: "t2", title: "A thud when the platform lands", provider: "claude", status: "needsInput" };
      store.useAgents.setState({
        tasks: new Map([...tasks, ["t2", t2]]),
        entries: new Map([
          ...entries,
          ["t2", [{ type: "user", text: t2.title, attachments: [], sentMs: Date.now() - 60_000, doneMs: null }]],
        ]),
      });
      const h = window.__ipc.handlers;
      h.engine_copies = () => ({ landing: 2, keeps: true, queued: [], copies });
      h.engine_copy_landed = () => ({ landing: 2, entries: [] });
      h.engine_copy_frame = ({ copy }) => ({
        step: copy === "walk" ? 360 : 131,
        width: 960,
        height: 540,
        png: drawn,
        ms: 1,
        sentAt: 0,
        view: null,
        viewProjection: null,
      });
    },
    {
      drawn: DRAWN,
      copies: [
        copy("walk", 2, "Claude", "Keep the walker inside", ["walker.Transform.x"], 360),
        copy("thud", 3, "Codex", "A thud when the platform lands", ["platform.Transform.y", "state:demo.luau"], 131),
      ],
    },
  );
  // One game: the things each copy's change is about, dashed in its agent's colour.
  const stage = page.locator("[data-stage]");
  const walker = stage.locator('[data-copy-tag="e8.0"]');
  await expect(walker).toHaveText("Claude · walker · in its copy");
  const platform = stage.locator("[data-copy-tag]").filter({ hasText: "platform" });
  await expect(platform).toHaveText("Codex · platform · needs you");
  await expect(platform).toHaveAttribute("data-needs", "true");
  expect(
    await stage
      .locator("[data-copy-on]")
      .first()
      .evaluate((el) => getComputedStyle(el).borderTopStyle),
  ).toBe("dashed");
  await shots(page, "party-copies-one-game");

  // Each one's copy: side by side, each in its agent's colour, the one that waits ringed amber.
  await page.getByRole("radio", { name: "Each one's copy" }).click();
  const grid = page.getByTestId("copies-seen");
  const walk = grid.locator('[data-copy-seen="walk"]');
  const thud = grid.locator('[data-copy-seen="thud"]');
  await expect(walk).toHaveAttribute("data-tone", "blu");
  await expect(walk).toHaveAttribute("data-state", "working");
  await expect(thud).toHaveAttribute("data-state", "needsYou");
  await expect(thud).toContainText("Codex its copy · step 131 · needs you");
  await expect(walk.getByRole("img")).toBeVisible();
  await shots(page, "party-copies-each");
  // Its tag opens its conversation.
  await thud.getByRole("button", { name: /Codex/ }).click();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/features/agents/store.ts";
        return (await import(/* @vite-ignore */ path)).useAgents.getState().docked;
      }),
    )
    .toBe("t2");
});

test("a note pinned on a thing: the Party reads it on the picture, asks the agent about it, resolves it", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Keep the walker inside", status: "ready", steps: [] });
  const run = (id: string, arg?: unknown) =>
    page.evaluate(
      async ({ id, arg }) => {
        const path = "/src/platform/actions.ts";
        await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
      },
      { id, arg },
    );
  await run("studio.selectEntity", "e8.0");
  await run("studio.note.add");
  const writing = page.getByRole("dialog", { name: "A note on walker" });
  await writing
    .getByRole("textbox", { name: "A note for the Party" })
    .fill("Too fast for a first room: half its speed?");

  await writing.getByRole("button", { name: "Pin" }).click();
  // The pin on the thing, with its count; its card says who wrote it and at which moment.
  const pin = page.locator('[data-note-pin="walker"]');

  await expect(pin).toHaveText("1");
  const card = page.getByTestId("note-card");
  await expect(card).toContainText("walker");
  await expect(card).toContainText("at 0:00.0");
  await expect(card).toContainText("You Too fast for a first room: half its speed?");
  // Kept in this editor until the engine keeps notes.
  await expect(card).toContainText("Kept in this editor until the engine keeps notes.");
  // The card has no field of its own: words to an agent go to the one composer.
  await expect(card.getByRole("textbox")).toHaveCount(0);
  // Writing in a note sends no key to the game, and a press in it picks nothing.
  await expect(page.getByText("Keys go to the game")).toHaveCount(0);
  await expect(page.locator('[data-thing="e8.0"]')).toHaveAttribute("aria-selected", "true");
  await shots(page, "party-note");
  // Ask the agent: the note goes to the composer, carried whole as a tag.
  await card.getByRole("button", { name: "Ask Claude" }).click();
  const message = conversation(page).getByRole("textbox", { name: "Message" });
  await expect(message).toContainText("About the note on walker: Too fast for a first room: half its speed?");
  expect(
    await page.evaluate(async () => {
      const path = "/src/features/agents/store.ts";
      const { composers } = (await import(/* @vite-ignore */ path)).useAgents.getState();
      return composers.get("t1").references.map((r: { id: string }) => r.id.split(":")[0]);
    }),
  ).toEqual(["thing", "moment", "said"]);
  // Resolved, the pin goes.
  await page.getByTestId("note-card").getByRole("button", { name: "Resolve" }).click();
  await expect(pin).toHaveCount(0);
});
