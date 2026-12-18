import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import type { AgentTask, ExternalSession } from "../src/bindings";

const task: AgentTask = {
  id: "imported-session",
  title: "Cursor saved investigation",
  projectRoot: "/dev/acme-api",
  provider: "cursor",
  status: "ready",
  isolation: "local",
  model: null,
  cwd: "/dev/acme-api",
  branch: null,
  base: null,
  baseCommit: null,
  error: null,
  createdMs: 1,
  updatedMs: Date.now(),
  config: [],
  commands: [],
  usage: null,
  queue: [],
};
const external: ExternalSession[] = [
  {
    provider: "codex",
    sessionId: "codex-session",
    title: "Codex saved investigation",
    cwd: "/dev/acme-api",
    updatedMs: null,
  },
  { provider: "cursor", sessionId: "cursor-session", title: task.title, cwd: "/dev/acme-api", updatedMs: Date.now() },
  {
    provider: "opencode",
    sessionId: "opencode-session",
    title: "OpenCode saved investigation",
    cwd: "/dev/acme-api",
    updatedMs: Date.now() - 1000,
  },
];

for (const width of [240, 380]) {
  test(`Sessions filters and continues at ${width}px`, async ({ workbench: page }) => {
    await stubDesktop(page);
    await page.evaluate(
      async ({ external, task, width }) => {
        const storePath = "/src/features/agents/store.ts";
        const actionsPath = "/src/platform/actions.ts";
        const windowsPath = "/src/workbench/toolwindows/store.ts";
        const store = await import(storePath);
        window.__ipc.handlers.agent_external_sessions = () => ({ sessions: external, errors: [] });
        window.__ipc.handlers.agent_import_session = () => task;
        window.__ipc.handlers.agent_entries = () => [];
        window.__ipc.handlers.agent_commands = () => [];
        window.__ipc.handlers.agent_config = () => [];
        store.useAgents.setState({
          loaded: true,
          tasks: new Map(),
          external: [],
          externalError: null,
          sessionLocation: "editor",
        });
        await (await import(actionsPath)).executeAction("agents.sessions");
        (await import(windowsPath)).setToolWindowSize("right", width);
      },
      { external, task, width },
    );
    const sessions = page
      .locator("section")
      .filter({ has: page.getByRole("searchbox", { name: "Search sessions" }) })
      .last();
    await expect(sessions.getByRole("article")).toHaveCount(3);
    await sessions.getByRole("button", { name: "Cursor", exact: true }).click();
    await expect(sessions.getByRole("article")).toHaveCount(1);
    await expect(sessions.getByText(task.title, { exact: true })).toBeVisible();
    await sessions.getByRole("button", { name: "OpenCode", exact: true }).click();
    await expect(sessions.getByText("OpenCode saved investigation", { exact: true })).toBeVisible();
    await sessions.getByRole("button", { name: "All", exact: true }).click();
    await sessions.getByRole("searchbox", { name: "Search sessions" }).fill("Cursor");
    await expect(sessions.getByRole("article")).toHaveCount(1);
    const geometry = await sessions.evaluate((element) => {
      const list = element.querySelector("[aria-busy]")!;
      const button = element.querySelector("article button")!.getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      return {
        width: bounds.width,
        listWidth: list.clientWidth,
        scrollWidth: list.scrollWidth,
        buttonLeft: button.left - bounds.left,
        buttonRight: button.right - bounds.left,
      };
    });
    expect(Math.abs(geometry.width - width)).toBeLessThanOrEqual(2);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.listWidth + 1);
    expect(geometry.buttonLeft).toBeGreaterThanOrEqual(0);
    expect(geometry.buttonRight).toBeLessThanOrEqual(geometry.width);
    if (process.env.OPENIDEA_SESSIONS_SHOTS) {
      await page.screenshot({
        path: `${process.env.OPENIDEA_SESSIONS_SHOTS}/sessions-${width}.png`,
        animations: "disabled",
      });
    }
    await sessions.getByRole("button", { name: `Continue here: ${task.title}` }).click();
    await expect
      .poll(() => ipcCalls(page, "agent_import_session"))
      .toEqual([{ provider: "cursor", sessionId: "cursor-session" }]);
    await expect(page.getByRole("tab", { name: task.title, exact: true })).toBeVisible();
    await expect(sessions.getByRole("status", { name: `Viewing: ${task.title}` })).toBeVisible();
    await page.evaluate(async (task) => {
      const storePath = "/src/features/agents/store.ts";
      const store = await import(storePath);
      const other = { ...task, id: "hal-chat", title: "HAL conversation", provider: "codex" };
      store.useAgents.setState((state: { tasks: Map<string, AgentTask> }) => ({
        tasks: new Map(state.tasks).set(other.id, other),
      }));
      store.openTask(other.id);
    }, task);
    const existingTab = page.getByRole("tab", { name: task.title, exact: true });
    await expect(existingTab).toHaveAttribute("aria-selected", "false");
    await expect(sessions.getByText("Already open", { exact: true })).toBeVisible();
    await sessions.getByRole("button", { name: `View: ${task.title}` }).click();
    await expect(existingTab).toHaveAttribute("aria-selected", "true");
    await expect(existingTab).toHaveCount(1);
    await expect(sessions.getByRole("status", { name: `Viewing: ${task.title}` })).toBeVisible();
    await existingTab.click({ button: "middle" });
    await expect(existingTab).toHaveCount(0);
    await sessions.getByRole("button", { name: `Open chat: ${task.title}` }).click();
    await expect(existingTab).toHaveAttribute("aria-selected", "true");
    expect(await ipcCalls(page, "agent_import_session")).toEqual([{ provider: "cursor", sessionId: "cursor-session" }]);
    expect(await ipcCalls(page, "agent_create")).toEqual([]);
    expect(await ipcCalls(page, "agent_prompt")).toEqual([]);
  });
}

test("Sessions separates unavailable providers from retryable failures", async ({ workbench: page }) => {
  await stubDesktop(page);
  await page.evaluate(async (external) => {
    const storePath = "/src/features/agents/store.ts";
    const actionsPath = "/src/platform/actions.ts";
    const windowsPath = "/src/workbench/toolwindows/store.ts";
    window.__ipc.handlers.agent_external_sessions = () => ({
      sessions: external.filter((s) => s.provider === "codex"),
      errors: [
        { provider: "cursor", kind: "unavailable", message: "Cursor is not installed in this fixture." },
        { provider: "opencode", kind: "failed", message: "Sign in to OpenCode and retry." },
      ],
    });
    (await import(storePath)).useAgents.setState({
      loaded: true,
      tasks: new Map(),
      external: [],
      externalError: null,
      externalProviderErrors: [],
    });
    await (await import(actionsPath)).executeAction("agents.sessions");
    (await import(windowsPath)).setToolWindowSize("right", 240);
  }, external);
  const sessions = page
    .locator("section")
    .filter({ has: page.getByRole("searchbox", { name: "Search sessions" }) })
    .last();
  await expect(sessions.getByRole("article")).toHaveCount(1);
  await expect(sessions.getByRole("alert")).toHaveText("OpenCode: Sign in to OpenCode and retry.");
  await expect(sessions.locator("summary")).toHaveText("Unavailable providers: Cursor");
  await sessions.getByRole("button", { name: "Cursor", exact: true }).click();
  await expect(sessions.getByRole("alert")).toHaveCount(0);
  await expect(sessions.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(sessions.getByText("Cursor: Cursor is not installed in this fixture.", { exact: true })).toBeVisible();
  await expect(sessions.getByText("No matching sessions", { exact: true })).toHaveCount(0);
  await sessions.getByRole("button", { name: "OpenCode", exact: true }).click();
  await expect(sessions.getByRole("alert")).toBeVisible();
  await page.evaluate((external) => {
    window.__ipc.handlers.agent_external_sessions = () => ({
      sessions: external.filter((s) => s.provider !== "cursor"),
      errors: [{ provider: "cursor", kind: "unavailable", message: "Cursor is not installed in this fixture." }],
    });
  }, external);
  await sessions.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(sessions.getByRole("alert")).toHaveCount(0);
  await expect(sessions.getByText("OpenCode saved investigation", { exact: true })).toBeVisible();
  expect(await ipcCalls(page, "agent_prompt")).toEqual([]);
});
