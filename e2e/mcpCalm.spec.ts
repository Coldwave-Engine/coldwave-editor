/**
 * The MCP servers popup and Skills in a game's conversation, calm: the frame's Connections rows, the
 * engine first and said for what it is, sentence-case groups, a switch per row for this conversation.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConversation } from "./handsFixture";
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

const server = (name: string, scope: string, command: string, args: string[]) => ({
  id: `${scope}::${name}`,
  name,
  scope,
  transport: "stdio",
  enabled: true,
  command,
  args,
  env: [],
  url: null,
  headers: [],
  agents: [],
  unapproved: false,
});

test.use({ viewport: { width: 1442, height: 862 } });

test("the MCP servers popup in a game is calm: the engine first, the editor, then the folder's and every project's servers", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Add a bat that swoops at the hero", status: "ready", steps: [] });
  await page.evaluate(
    ({ servers }) => {
      const h = window.__ipc.handlers;
      h.agent_mcp_list = () => servers;
      h.agent_mcp_discover_sources = () => [];
      h.agent_set_mcp_overrides = async ({ overrides }) => {
        const path = "/src/features/agents/store.ts";
        const store = await import(/* @vite-ignore */ path);
        return { ...store.useAgents.getState().tasks.get("t1"), mcpOverrides: overrides };
      };
    },
    {
      servers: [
        server("coldwave", "workspace", "/opt/engine/frost", ["mcp", "--join-file", "/dev/acme-api/.frost/join/t1"]),
        server("postgres-local", "workspace", "npx", ["-y", "server-postgres"]),
        server("blender", "user", "uvx", ["blender-mcp"]),
        server("github", "user", "npx", ["-y", "github-mcp"]),
      ],
    },
  );
  const box = conversation(page).getByRole("textbox", { name: "Message" });
  await box.click();
  await page.keyboard.type("/mc");
  await expect(page.getByRole("listbox", { name: "Commands" })).toContainText("/mcp");
  await page.keyboard.press("Enter");
  const popup = page.getByRole("dialog", { name: "MCP servers" });
  const calm = popup.getByTestId("mcp-calm");
  await expect(calm).toBeVisible();
  // Groups in sentence case, in this order; the engine first, said for what it is.
  await expect(calm.locator("[role=group]")).toHaveCount(4);
  expect(await calm.locator("[role=group]").evaluateAll((g) => g.map((e) => e.getAttribute("aria-label")))).toEqual([
    "The engine",
    "The editor",
    "This game's folder",
    "Every project",
  ]);
  const engine = calm.getByRole("group", { name: "The engine" });
  await expect(engine).toContainText("coldwave");
  await expect(engine).toContainText("The game's engine, joined to the game on screen");
  // No upstream name, no capitals, no transport pills.
  await expect(popup).not.toContainText("openidea");
  await expect(popup).not.toContainText("STDIO");
  for (const head of await calm.locator("[role=group] > div:first-child").all())
    expect(await head.evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
  await shots(page, "a11-popup");
  // A switch is for this conversation: off, the row goes quiet and says so.
  await calm.getByRole("switch", { name: "Use github in this conversation" }).click();
  await expect.poll(async () => (await ipcCalls(page, "agent_set_mcp_overrides")).length).toBe(1);
  expect((await ipcCalls(page, "agent_set_mcp_overrides"))[0]).toMatchObject({ overrides: { github: false } });
});

const skill = (name: string, source: string, description: string, mode = "auto") => ({
  skill: { name, description, path: `/skills/${name}/SKILL.md`, source, valid: true, warnings: [] },
  mode,
  origin: "none",
});

test("Skills in a game: /skills and the plus open them calm, this game's folder first, a switch for this conversation", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Make the room run faster", status: "ready", steps: [] });
  await page.evaluate(
    ({ skills }) => {
      const h = window.__ipc.handlers;
      h.agent_skills_list = () => skills;
      h.agent_set_skill_overrides = async ({ overrides }) => {
        const path = "/src/features/agents/store.ts";
        const store = await import(/* @vite-ignore */ path);
        return { ...store.useAgents.getState().tasks.get("t1"), skillOverrides: overrides };
      };
    },
    {
      skills: [
        skill("optimize", "claudeWorkspace", "Profile, change a copy, and keep only what the engine accepts"),
        skill("port", "workspace", "Bring a game in from another engine, a scene at a time"),
        skill("tdd", "user", "Write the failing test first", "slashOnly"),
      ],
    },
  );
  // Under the plus.
  await conversation(page).getByRole("button", { name: "Add Context" }).click();
  await page.getByRole("menuitem", { name: "Skills…" }).click();
  const popup = page.getByRole("dialog", { name: "Skills" });
  const calm = popup.getByTestId("skills-calm");
  await expect(calm).toBeVisible();
  expect(await calm.locator("[role=group]").evaluateAll((g) => g.map((e) => e.getAttribute("aria-label")))).toEqual([
    "This game's folder",
    "Every project",
  ]);
  await expect(calm).toContainText("Profile, change a copy, and keep only what the engine accepts");
  await expect(popup).not.toContainText("Auto");
  await expect(popup).not.toContainText("/Slash");
  await shots(page, "a10-skills");
  await calm.getByRole("switch", { name: "Use tdd in this conversation" }).click();
  await expect.poll(async () => (await ipcCalls(page, "agent_set_skill_overrides")).length).toBe(1);
  await page.keyboard.press("Escape");
  // And by /skills in the composer.
  const box = conversation(page).getByRole("textbox", { name: "Message" });
  await box.click();
  await page.keyboard.type("/skil");
  await expect(page.getByRole("listbox", { name: "Commands" })).toContainText("/skills");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Skills" }).getByTestId("skills-calm")).toBeVisible();
});

test("Skills search: one field over the game's skills and the engine's catalog, Update where it is newer, Add what is not here", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Bring the Godot level in", status: "ready", steps: [] });
  await page.evaluate(
    ({ skills, catalog }) => {
      const h = window.__ipc.handlers;
      let listed = catalog;
      let installed = skills;
      h.agent_skills_list = () => installed;
      // `frost skills --list --json` as the engine will answer it, through the host.
      h.engine_skills_list = () => listed;
      h.engine_skills_install = ({ names }) => {
        const name = (names as string[])[0]!;
        listed = listed.map((s) => (s.name === name ? { ...s, status: "same" } : s));
        const one = catalog.find((s) => s.name === name)!;
        installed = [
          ...installed,
          {
            skill: {
              name,
              description: one.description,
              path: `/skills/${name}/SKILL.md`,
              source: "claudeWorkspace",
              valid: true,
              warnings: [],
            },
            mode: "auto",
            origin: "none",
          },
        ];
        return { written: one.files, kept: [] };
      };
    },
    {
      skills: [
        skill("optimize", "claudeWorkspace", "Profile, change a copy, keep only what the engine accepts"),
        skill("coldwave", "claudeWorkspace", "The reference: commands, tools, the loop"),
        skill("port-from-unity", "claudeWorkspace", "Bring a Unity game in, a scene at a time"),
      ],
      catalog: [
        {
          name: "optimize",
          description: "Profile, change a copy",
          files: [".claude/skills/optimize/SKILL.md"],
          status: "same",
        },
        {
          name: "coldwave",
          description: "The reference",
          files: [".claude/skills/coldwave/SKILL.md"],
          status: "newer",
        },
        {
          name: "port-from-unity",
          description: "Bring a Unity game in",
          files: [".claude/skills/port-from-unity/SKILL.md"],
          status: "edited",
        },
        ...["godot", "defold", "unreal"].map((engine) => ({
          name: `port-from-${engine}`,
          description: `Bring a ${engine[0]!.toUpperCase()}${engine.slice(1)} game in, a scene at a time`,
          files: [
            `.claude/skills/port-from-${engine}/SKILL.md`,
            `.claude/skills/port-from-${engine}/${engine}-api.md`,
            `.claude/skills/port-from-${engine}/loop.md`,
          ],
          status: "new",
        })),
      ],
    },
  );
  await conversation(page).getByRole("button", { name: "Add Context" }).click();
  await page.getByRole("menuitem", { name: "Skills…" }).click();
  const popup = page.getByRole("dialog", { name: "Skills" });
  const calm = popup.getByTestId("skills-calm");
  // At rest: the game's skills, Update where the engine's are newer, then what the engine offers.
  const offers = calm.getByRole("group", { name: "The engine offers" });
  await expect(offers).toContainText("port-from-godot");
  const folder = calm.getByRole("group", { name: "This game's folder" });
  await expect(folder.getByRole("button", { name: "Update" })).toHaveCount(1);
  await expect(folder).toContainText("newer in the engine");
  await expect(folder).toContainText("edited here");
  await shots(page, "a10-skills-rest");
  // Searching: one field over both.
  await popup
    .getByRole("searchbox", { name: "Find a skill" })
    .or(popup.getByRole("textbox", { name: "Find a skill" }))
    .fill("port");
  const found = calm.getByRole("group", { name: "The catalog" });
  await expect(found).toContainText("3 found");
  await expect(found).toContainText("the engine · writes .claude/skills/port-from-godot/");
  await expect(calm.getByRole("group", { name: "In this game" })).toContainText("port-from-unity");
  await expect(calm).not.toContainText("optimize");
  await shots(page, "a10-skills-search");
  // Add: the engine writes it, the row says what came in and where.
  await found.getByRole("button", { name: "Add port-from-godot" }).click();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_skills_install"))[0])
    .toEqual({ names: ["port-from-godot"] });
  const mine = calm.getByRole("group", { name: "In this game" });
  await expect(mine).toContainText("port-from-godot");
  await expect(mine).toContainText("added · 3 files in .claude/skills/port-from-godot/");
  await expect(mine.getByRole("switch", { name: "Use port-from-godot in this conversation" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(mine.getByRole("button", { name: "Undo" })).toBeVisible();
  await shots(page, "a10-skills-added");
});
