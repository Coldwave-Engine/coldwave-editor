/** The real shared composer talks only to synthetic IPC; no Crew task is created remotely. */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, openFromTree, stubDesktop, test } from "./fixtures";

declare global {
  interface Window {
    __crewCreationFixture: { handoff(source: boolean): void };
  }
}

async function fixture(page: Page) {
  await openFromTree(page, "README.md");
  await stubDesktop(page);
  await page.evaluate(async () => {
    const crewPath = "/src/features/crew/store.ts";
    const agentsPath = "/src/features/agents/store.ts";
    const projectPath = "/src/platform/project.ts";
    const { crewSurface } = await import(crewPath);
    const { useAgents } = await import(agentsPath);
    const { useProject } = await import(projectPath);
    const root = useProject.getState().project.root;
    const task = {
      id: "created-in-composer",
      title: "Check session recovery",
      prompt: "",
      state: "RUNNING",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    let selection: Record<string, unknown> | null = null;
    let batch = 0;
    let nextId = 0;
    const events: unknown[] = [];
    let pending: unknown[] = [];
    const event = (kind: string, text: string, extra = {}) =>
      events.push({ type: "event", id: ++nextId, event: { kind, text, at: new Date().toISOString(), ...extra } });
    window.__crewCreationFixture = {
      handoff(source) {
        selection = {
          kind: "newTask",
          root,
          account: "alice",
          handoffId: crypto.randomUUID(),
          draft: source
            ? {
                team: "platform",
                prompt: "Check session recovery for this issue.",
                projectIds: [97],
                mode: "plan",
                source: { kind: "gitlab", issueIid: 37 },
                model: "model-1",
                effort: "high",
                deviceId: "desktop",
                autoMr: false,
                targetBranch: "release",
              }
            : { team: "", prompt: "", projectIds: [], mode: "work" },
        };
      },
    };
    for (const name of ["crew_layout", "crew_focus", "crew_close", "crew_theme", "crew_account_controls"])
      window.__ipc.handlers[name] = () => null;
    window.__ipc.handlers.crew_status = () => ({ state: "ready", account: "alice" });
    window.__ipc.handlers.crew_server = () => "https://crew.example.test";
    window.__ipc.handlers.crew_open = () => ({ state: "ready", account: "alice" });
    window.__ipc.handlers.crew_chat_selection = () => selection;
    window.__ipc.handlers.crew_chat_request = ({ operation }) => {
      const op = operation as Record<string, unknown>;
      let body: unknown = {};
      if (op.kind === "newTaskHandoffComplete") selection = null;
      else if (op.kind === "taskOptions")
        body = {
          team: "platform",
          teams: [{ name: "platform", display_name: "Platform", member: true }],
          repositories: [{ id: 1, path: "platform/service", name: "service", default_branch: "main" }],
          models: [{ id: "model-1", name: "Model one" }],
          devices: [{ id: "desktop", name: "Work laptop", online: false, capacity: 1, running: 1, task_outputs: true }],
          defaults: { auto_mr: true, auto_fix: false },
        };
      else if (op.kind === "taskCreate") {
        task.prompt = String((op.input as Record<string, unknown>).prompt);
        event("text", "I’m checking the session recovery flow.");
        events.push({ type: "replayed" });
        pending = events.splice(0);
        body = { id: task.id, title: task.title, state: task.state };
      } else if (op.kind === "task")
        body = { task, is_owner: true, can_message: true, can_refine: false, can_answer: true };
      else if (op.kind === "streamPoll") {
        if ((op.ack as { batch?: number } | null)?.batch === batch) pending = events.splice(0);
        body = { generation: "created-task-stream", batch: ++batch, events: pending };
      } else if (op.kind === "taskSend") {
        event("user", String(op.text), { meta: { by: "alice" } });
        event("text", "I’ll cover expired sessions too.");
        body = { ok: true };
      }
      return { status: 200, body };
    };
    useAgents.setState({ loaded: true, sessionLocation: "editor" });
    crewSurface.state.setState({ status: { state: "ready", account: "alice" } });
  });
}

const operations = async (page: Page, kind: string) =>
  (await ipcCalls(page, "crew_chat_request"))
    .map((call) => call.operation as Record<string, unknown>)
    .filter((operation) => operation.kind === kind);

test("a blank Crew task uses the shared composer and opens one native task with a working reply", async ({
  workbench: page,
}) => {
  await fixture(page);
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    await (await import(path)).setTheme("dark");
  });
  await page.evaluate(() => window.__crewCreationFixture.handoff(false));
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(composer).toBeVisible();
  await expect(page.getByRole("button", { name: "Team", exact: true })).toHaveText("Platform");
  await expect(page.getByRole("button", { name: "Task type", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Device", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  expect(await operations(page, "taskCreate")).toEqual([]);
  await page.getByRole("button", { name: "Repository", exact: true }).click();
  await page.getByRole("option", { name: "platform/service", exact: true }).click();
  await composer.fill("Check session recovery.");
  await page.screenshot({ path: "target/crew-task-composer/creation-dark.png", animations: "disabled" });
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const tab = page.getByRole("tab", { name: /^Check session recovery/ });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(tab).toHaveCount(1);
  const agents = page.getByRole("tree", { name: "Agent tasks" });
  await expect(agents.getByText("Check session recovery", { exact: true })).toBeVisible();
  await expect(page.getByText("I’m checking the session recovery flow.", { exact: true })).toBeVisible();
  await composer.fill("Include expired sessions.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("I’ll cover expired sessions too.", { exact: true })).toBeVisible();
  expect(await operations(page, "taskCreate")).toEqual([
    {
      kind: "taskCreate",
      input: {
        team: "platform",
        prompt: expect.stringContaining("Check session recovery.\n\nSelected context"),
        projectIds: [1],
        mode: "work",
        autoMr: true,
        autoFix: false,
        source: { kind: "describe" },
      },
    },
  ]);
  expect(await operations(page, "taskSend")).toEqual([
    { kind: "taskSend", taskId: "created-in-composer", text: "Include expired sessions.", mode: "message" },
  ]);
});

test("a prepared source keeps its typed metadata and settings through the same native composer", async ({
  workbench: page,
}) => {
  await fixture(page);
  await page.evaluate(() => window.__crewCreationFixture.handoff(true));
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(composer).toContainText("Check session recovery for this issue.");
  await expect(page.getByRole("button", { name: "Repository", exact: true }).first()).toHaveText("Repository #97");
  await expect(page.getByRole("button", { name: "Task type", exact: true })).toHaveText("Plan only");
  await expect(page.getByRole("button", { name: "Model", exact: true })).toHaveText("Model one");
  await expect(page.getByRole("button", { name: "Effort", exact: true })).toHaveText("High");
  await expect(page.getByRole("button", { name: "Device", exact: true })).toHaveText("Work laptop");
  expect(await operations(page, "taskCreate")).toEqual([]);
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    await (await import(path)).setTheme("light");
  });
  await page.screenshot({ path: "target/crew-task-composer/creation-source-light.png", animations: "disabled" });
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^Check session recovery/ })).toHaveAttribute("aria-selected", "true");
  expect(await operations(page, "taskCreate")).toEqual([
    {
      kind: "taskCreate",
      input: {
        team: "platform",
        prompt: expect.stringContaining("Check session recovery for this issue.\n\nSelected context"),
        projectIds: [97],
        mode: "plan",
        model: "model-1",
        effort: "high",
        deviceId: "desktop",
        autoMr: false,
        autoFix: false,
        targetBranch: "release",
        source: { kind: "gitlab", issueIid: 37 },
      },
    },
  ]);
});
