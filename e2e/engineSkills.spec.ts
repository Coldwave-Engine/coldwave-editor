/** Skills through the composer's existing popup, with local engine answers and no agent turn. */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import type { EngineSkill } from "../src/bindings";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConversation } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const skills = join(dirname(fileURLToPath(import.meta.url)), "../crates/ide-engine/tests/fixtures/skills");
const recorded = (name: string) => JSON.parse(readFileSync(join(skills, name), "utf8"));
const reference = recorded("list-newer.json");
const ports = recorded("ports-new.json");
const old = recorded("old-refused.json");

const SHOTS = process.env.STUDIO_SHOTS;
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');
const catalog = [...JSON.parse(reference.stdout), ...JSON.parse(ports.stdout)].map((s: EngineSkill) => ({
  ...s,
  files: s.files.map((file) => `.claude/skills/${file}`),
}));

test.use({ viewport: { width: 1442, height: 862 } });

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

async function setup(page: Page, legacy = false) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Check the game's skills", status: "ready", steps: [] });
  await page.evaluate(
    ({ catalog, legacy, refused }) => {
      const h = window.__ipc.handlers;
      let listed = catalog;
      let installed = [catalog.find((s) => s.name === "frost-core")!];
      h.agent_skills_list = () =>
        installed.map((s) => ({
          skill: {
            name: s.name,
            description: s.description,
            path: `/dev/acme-api/.claude/skills/${s.name}`,
            source: "claudeWorkspace",
            valid: true,
            warnings: [],
          },
          mode: "auto",
          origin: "none",
        }));
      h.engine_skills_list = () => {
        if (legacy) throw { kind: "unavailable", message: refused };
        return listed;
      };
      h.engine_skills_install = ({ names }) => {
        const name = (names as string[])[0]!;
        const one = listed.find((s) => s.name === name)!;
        listed = listed.map((s) => (s.name === name ? { ...s, status: "same" } : s));
        installed = [...installed.filter((s) => s.name !== name), { ...one, status: "same" }];
        return { written: one.files, kept: [] };
      };
      h.engine_skills_remove = ({ name }) => {
        const one = listed.find((s) => s.name === name)!;
        listed = listed.map((s) => (s.name === name ? { ...s, status: "new" } : s));
        installed = installed.filter((s) => s.name !== name);
        return { written: one.files, kept: [] };
      };
    },
    { catalog, legacy, refused: old.stderr.split("\n")[0]! },
  );
  await conversation(page).getByRole("button", { name: "Add Context" }).click();
  await page.getByRole("menuitem", { name: "Skills…" }).click();
  const popup = page.getByRole("dialog", { name: "Skills", exact: true });
  await expect(popup.getByTestId("skills-calm")).toBeVisible();
  return popup;
}

test("search, Add, Update, Remove and Undo use the engine's list in the existing composer popup", async ({
  workbench: page,
}) => {
  const popup = await setup(page);
  const calm = popup.getByTestId("skills-calm");
  const search = popup
    .getByRole("searchbox", { name: "Find a skill" })
    .or(popup.getByRole("textbox", { name: "Find a skill" }));
  await expect(calm.getByRole("button", { name: "Update", exact: true })).toBeVisible();
  await shots(page, "skills-rest");
  await calm.getByRole("button", { name: "Update", exact: true }).click();
  await expect(calm).toContainText("updated · 1 file written");
  await expect(calm.getByRole("button", { name: "Update", exact: true })).toHaveCount(0);
  await shots(page, "skills-updated");
  await search.fill("port");
  await expect(calm.getByRole("group", { name: "The catalog" })).toContainText("5 found");
  await shots(page, "skills-search");
  await calm.getByRole("button", { name: "Add port-from-godot" }).click();
  const mine = calm.getByRole("group", { name: "In this game" });
  await expect(mine).toContainText("added · 9 files in .claude/skills/port-from-godot/");
  await expect(mine.getByRole("switch", { name: "Use port-from-godot in this conversation" })).toBeVisible();
  await shots(page, "skills-added");
  await calm.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(calm.getByRole("button", { name: "Add port-from-godot" })).toBeVisible();
  await expect(mine).toHaveCount(0);
  await search.fill("frost-core");
  await calm.getByRole("button", { name: "Remove frost-core" }).click();
  await expect(calm).toContainText("removed · 1 file");
  await expect(calm.getByRole("switch", { name: "Use frost-core in this conversation" })).toHaveCount(0);
  await shots(page, "skills-removed");
  await calm.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(calm).toContainText("restored · 1 file written");
  await expect(calm.getByRole("switch", { name: "Use frost-core in this conversation" })).toBeVisible();
  await shots(page, "skills-restored");
  // The slash entry opens this same list and no second conversation input.
  await page.keyboard.press("Escape");
  const box = conversation(page).getByRole("textbox", { name: "Message" });
  await box.fill("/skil");
  await expect(page.getByRole("listbox", { name: "Commands" })).toContainText("/skills");
  await page.keyboard.press("Enter");
  await expect(popup.getByTestId("skills-calm")).toBeVisible();
  await expect(popup.getByRole("textbox", { name: "Message" })).toHaveCount(0);
  expect(await ipcCalls(page, "engine_skills_install")).toEqual([
    { names: ["frost-core"] },
    { names: ["port-from-godot"] },
    { names: ["frost-core"] },
  ]);
  expect(await ipcCalls(page, "engine_skills_remove")).toEqual([{ name: "port-from-godot" }, { name: "frost-core" }]);
  expect(await ipcCalls(page, "agent_send")).toEqual([]);
});

test("r336 keeps the game's skills and one quiet explanation", async ({ workbench: page }) => {
  const popup = await setup(page, true);
  await expect(popup).toContainText("This engine does not list skills. Showing this game's skills.");
  await expect(popup.getByRole("switch", { name: "Use frost-core in this conversation" })).toBeVisible();
  await expect(popup).not.toContainText("E0501");
  await expect(popup.getByRole("button", { name: /^(Add |Remove |Update)/ })).toHaveCount(0);
  await shots(page, "skills-old-engine");
});
