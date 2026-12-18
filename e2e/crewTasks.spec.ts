/** Confirmed task handoffs exercise the native provider with synthetic IPC; no Crew writes occur. */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, openFromTree, stubDesktop, test } from "./fixtures";

declare global {
  interface Window {
    __crewTaskFixture: { handoff(): void; complete(): void };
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
      id: "native-task-example",
      title: "Verify the session recovery flow",
      prompt: "Check session recovery and cover the retry path.",
      state: "RUNNING",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    let selection: Record<string, unknown> | null = null;
    let batch = 0;
    let nextId = 0;
    const events: unknown[] = [];
    const event = (kind: string, text: string, extra = {}) =>
      events.push({ type: "event", id: ++nextId, event: { kind, text, at: new Date().toISOString(), ...extra } });
    event("text", "I’m checking the session recovery flow.");
    events.push({ type: "replayed" });
    let pending = events.splice(0);
    window.__crewTaskFixture = {
      handoff() {
        selection = { kind: "task", root, account: "alice", taskId: task.id, handoffId: crypto.randomUUID() };
      },
      complete() {
        task.state = "DONE";
        event("text", "Session recovery is verified. The retry path is covered.");
        event("system", "Task completed");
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
      if (op.kind === "task")
        body = { task, is_owner: true, can_message: task.state !== "DONE", can_refine: false, can_answer: true };
      else if (op.kind === "taskHandoffComplete") selection = null;
      else if (op.kind === "streamPoll") {
        if ((op.ack as { batch?: number } | null)?.batch === batch) pending = events.splice(0);
        body = { generation: "task-stream", batch: ++batch, events: pending };
      } else if (op.kind === "taskSend") {
        event("user", String(op.text), { meta: { by: "alice" } });
        event("text", "I’ll include the expired-session case.");
        event("ask", "Which recovery behavior should I verify?", {
          ask: {
            id: "ask-recovery",
            type: "question",
            title: "Which recovery behavior should I verify?",
            questions: [
              {
                question: "Recovery behavior",
                options: [{ label: "Keep the draft" }, { label: "Clear the draft" }],
                custom: false,
              },
            ],
          },
        });
        task.state = "AWAITING_USER";
        body = { ok: true };
      } else if (op.kind === "taskAnswer") {
        event("ask", "Keep the draft", { status: "answered", ask: { id: "ask-recovery" } });
        event("text", "I’ll verify that the draft survives reauthentication.");
        task.state = "RUNNING";
        body = { ok: true };
      }
      return { status: 200, body };
    };
    useAgents.setState({ loaded: true, sessionLocation: "editor" });
    crewSurface.state.setState({ status: { state: "ready", account: "alice" } });
  });
}

test("Crew task creation focuses one native chat, follows progress and uses the shared reply and question UI", async ({
  workbench: page,
}) => {
  await fixture(page);
  await page.screenshot({ path: "target/crew-native-tasks/before-handoff.png", animations: "disabled" });
  await page.evaluate(() => window.__crewTaskFixture.handoff());
  const tab = page.getByRole("tab", { name: /^Verify the session recovery flow/ });
  const agents = page.getByRole("tree", { name: "Agent tasks" });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(agents).toBeVisible();
  await expect(agents.getByText("Verify the session recovery flow", { exact: true })).toBeVisible();
  await expect(page.getByText("I’m checking the session recovery flow.", { exact: true })).toBeVisible();
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Include expired sessions.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("I’ll include the expired-session case.", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /Keep the draft/ }).click();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByText("I’ll verify that the draft survives reauthentication.", { exact: true })).toBeVisible();
  await composer.fill("Unsent follow-up");
  await page.getByRole("tab", { name: "README.md", exact: true }).click();
  await agents.getByText("Verify the session recovery flow", { exact: true }).dblclick();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(composer).toContainText("Unsent follow-up");
  await page.evaluate(() => window.__crewTaskFixture.handoff());
  await expect
    .poll(
      async () =>
        (await ipcCalls(page, "crew_chat_request")).filter(
          (call) => (call.operation as { kind: string }).kind === "taskHandoffComplete",
        ).length,
    )
    .toBe(2);
  await expect(tab).toHaveCount(1);
  await expect(composer).toContainText("Unsent follow-up");
  await page.screenshot({ path: "target/crew-native-tasks/after-active-dark.png", animations: "disabled" });
  await page.evaluate(() => window.__crewTaskFixture.complete());
  await expect(
    page.getByText("Session recovery is verified. The retry path is covered.", { exact: true }),
  ).toBeVisible();
  await expect(agents.getByText("Ready to Review", { exact: false })).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    await (await import(path)).setTheme("light");
  });
  await page.screenshot({ path: "target/crew-native-tasks/after-completed-light.png", animations: "disabled" });
  const calls = await ipcCalls(page, "crew_chat_request");
  expect(
    calls.filter((call) => (call.operation as { kind: string }).kind === "taskSend").map((call) => call.operation),
  ).toEqual([{ kind: "taskSend", taskId: "native-task-example", text: "Include expired sessions.", mode: "message" }]);
  expect(
    calls.filter((call) => (call.operation as { kind: string }).kind === "taskAnswer").map((call) => call.operation),
  ).toEqual([
    { kind: "taskAnswer", taskId: "native-task-example", askId: "ask-recovery", answers: [["Keep the draft"]] },
  ]);
});
