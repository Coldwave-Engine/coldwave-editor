/** Synthetic service replies exercise the production plugin adapter, native transcript and shared Composer. */
import type { Page } from "@playwright/test";
import type { AgentEntry } from "../src/bindings";
import type { AgentConversationReview } from "../src/workbench/agentConversations";
import { expect, test } from "./fixtures";

interface FixtureSnapshot {
  version: number;
  id: string;
  revision: number;
  title: string;
  status: string;
  entries: AgentEntry[];
  canSend: boolean;
  review?: AgentConversationReview;
}
interface FixtureCall {
  command: string;
  args: Record<string, unknown>;
}
declare global {
  interface Window {
    __ticketCalls: FixtureCall[];
  }
}
const target = { providerId: "test.ticket.draft", kind: "task", id: "synthetic-ticket", root: "/dev/acme-api" };

async function installFixture(page: Page, reopen = false) {
  await page.evaluate(
    async ({ target, reopen }) => {
      const backendPath = "/src/features/plugins/backend.ts",
        storePath = "/src/features/plugins/store.ts";
      const agentsPath = "/src/features/agents/store.ts",
        actionsPath = "/src/platform/actions.ts";
      const { createMemoryPluginsBackend, setPluginsBackend } = await import(backendPath);
      const { usePlugins } = await import(storePath);
      const { useAgents } = await import(agentsPath);
      const { executeAction } = await import(actionsPath);
      const contextPath = "/src/workbench/agentContext.ts";
      const { registerAgentContextProvider, registerAgentExecutionRoute, AgentContextUnavailableError } = await import(
        contextPath
      );
      registerAgentExecutionRoute({
        id: "test.destination",
        label: "Another environment",
        providerId: "test.provider",
        start: async () => {
          throw Error("Destination must not start during this preview");
        },
      });
      registerAgentContextProvider({
        id: "test.signed-out-crew",
        label: "Crew",
        triggers: ["@"],
        search: async () => {
          throw new AgentContextUnavailableError("Connect Crew");
        },
        resolve: async () => {
          throw new AgentContextUnavailableError("Connect Crew");
        },
      });
      const base = createMemoryPluginsBackend();
      const template = (await base.list()).plugins[0];
      const plugins = [
        { ...template, id: "test.ticket", name: "Brief", status: "inactive", enabled: true, hasCode: true },
      ];
      let state: FixtureSnapshot | null = JSON.parse(localStorage.getItem("test.ticket.snapshot") || "null");
      window.__ticketCalls = JSON.parse(localStorage.getItem("test.ticket.calls") || "[]");
      const save = () => {
        localStorage.setItem("test.ticket.snapshot", JSON.stringify(state));
        localStorage.setItem("test.ticket.calls", JSON.stringify(window.__ticketCalls));
      };
      const question = (id: number, title: string, key: string, label: string): AgentEntry => ({
        type: "permission",
        id,
        title,
        options: [],
        chosen: null,
        questions: [{ answerKey: key, question: title, options: [{ label }] }],
      });
      const card = (revision: number): AgentConversationReview => ({
        id: "draft",
        revision,
        title: "Ticket draft",
        status: "Not created",
        fields: [
          { id: "project", label: "Project", kind: "text", value: "ABC", readOnly: true },
          { id: "title", label: "Title", kind: "text", value: "Restore expired session" },
          {
            id: "description",
            label: "Description",
            kind: "multiline",
            value: "Reproduce the expired session and test the retry path.",
          },
        ],
        actions: [{ id: "create", label: "Create ticket", primary: true }],
      });
      setPluginsBackend({
        ...base,
        list: async () => ({ ...(await base.list()), plugins }),
        runCommand: async (_plugin: string, command: string, arg: string | null) => {
          const args = JSON.parse(arg || "{}");
          window.__ticketCalls.push({ command, args });
          save();
          if (command === "search")
            return JSON.stringify([{ id: "brief", label: "Brief", description: "Review a ticket in chat" }]);
          if (command === "resolve")
            return JSON.stringify({
              id: "brief",
              kind: "recipient",
              label: "Brief",
              token: "@Brief",
              text: "Prepare a ticket for review.",
            });
          if (command === "conversation.start") {
            state = {
              version: 1,
              id: target.id,
              revision: 1,
              title: "Ticket: expired session",
              status: "waiting",
              canSend: true,
              entries: [
                { type: "user", text: args.text, attachments: [] },
                { type: "agent", text: "I’ll prepare a draft. Choose the project first." },
                question(1, "Choose project", "project", "ABC"),
              ],
            };
            save();
            return JSON.stringify({ accepted: true, conversation: target });
          }
          if (command !== "conversation" || !state || args.root !== target.root || args.conversationId !== target.id)
            throw Error("Invalid synthetic conversation request");
          if (args.operation === "open" || args.operation === "reload") return JSON.stringify(state);
          if (args.baseRevision !== state.revision) throw Error("Stale synthetic conversation");
          state.revision++;
          if (args.operation === "respond") {
            const permission = state.entries.find(
              (entry) => entry.type === "permission" && entry.id === args.permission,
            );
            if (!permission || permission.type !== "permission" || permission.chosen !== null)
              throw Error("Question already answered");
            permission.chosen = args.option;
            if (args.permission === 1)
              state.entries.push(question(2, "Where does this happen?", "platform", "Desktop"));
            else if (args.permission === 2) {
              state.entries.push({
                type: "agent",
                text: "The draft is ready. You can edit it here or ask me to refine it.",
              });
              state.review = card(state.revision);
            } else {
              state.review = {
                id: "continue",
                revision: state.revision,
                title: "Continue from this ticket",
                status: "ABC-42",
                fields: [],
                actions: [{ id: "plan", label: "Plan implementation", primary: true }],
              };
            }
          } else if (args.operation === "send") {
            if (!state.review || state.review.id !== "draft") throw Error("Draft required for refinement");
            state.entries.push(
              { type: "user", text: args.text, attachments: [] },
              { type: "agent", text: "Added keyboard access to the acceptance criteria." },
            );
            const description = state.review.fields.find((field) => field.id === "description")!;
            description.value += "\nKeyboard access must also work.";
          } else if (args.operation === "review") {
            const review = args.review;
            if (!state.review || review.cardId !== state.review.id || review.revision !== state.revision - 1)
              throw Error("Stale synthetic review");
            for (const field of state.review.fields) field.value = review.values[field.id];
            if (review.action !== null && args.confirmed !== true) throw Error("Explicit confirmation required");
            if (review.action === "create") {
              state.entries.push({ type: "agent", text: "Created ABC-42 from your reviewed draft." });
              state.canSend = false;
              state.review = {
                id: "continue",
                revision: state.revision,
                title: "Continue from this ticket",
                status: "ABC-42",
                fields: [],
                actions: [{ id: "repositories", label: "Choose repositories", primary: true }],
              };
            } else if (review.action === "repositories") {
              state.entries.push(question(3, "Choose repositories", "repositories", "team/app"));
              state.review = undefined;
            } else if (review.action === "plan") {
              state.entries.push({ type: "agent", text: "Implementation plan requested for ABC-42." });
              state.review = undefined;
              state.status = "completed";
            }
          }
          if (state.review) state.review.revision = state.revision;
          save();
          return JSON.stringify(state);
        },
      });
      usePlugins.setState({
        plugins,
        ui: [
          {
            pluginId: "test.ticket",
            point: "agentContextProviders",
            key: target.providerId,
            decl: {
              id: target.providerId,
              label: "Brief",
              triggers: ["@"],
              searchCommand: "search",
              resolveCommand: "resolve",
              submitCommand: "conversation.start",
              conversationCommand: "conversation",
            },
          },
        ],
      });
      useAgents.setState({ loaded: true, sessionLocation: "editor" });
      await executeAction(reopen ? "agents.openConversation" : "agents.newTask", reopen ? target : undefined);
    },
    { target, reopen },
  );
}

const calls = (page: Page, operation: string) =>
  page.evaluate((operation) => window.__ticketCalls.filter((call) => call.args.operation === operation), operation);

test("mention uses native chat for clarification, saved review, refinement and separately approved writes", async ({
  workbench: page,
}) => {
  await installFixture(page);
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("@Medi");
  await page.getByRole("option", { name: /Brief/ }).click();
  const localMachine =
    process.platform === "darwin" ? "This Mac" : process.platform === "win32" ? "This PC" : "This computer";
  await expect(page.getByRole("button", { name: "Execution route", exact: true })).toContainText(localMachine);
  await expect(
    page.getByRole("region", { name: "Editor", exact: true }).getByRole("button", { name: "Project", exact: true }),
  ).toContainText("acme-api");
  await expect(composer.locator('[data-recipient-id="brief"]')).toHaveCount(1);
  await expect(page.getByText("Recipient: Brief", { exact: true })).toHaveCount(0);
  await expect
    .poll(() =>
      composer.evaluate(async (element) => {
        const modulePath = "/e2e/browser-modules/codemirror-view.ts";
        const { EditorView } = await import(modulePath);
        return EditorView.findFromDOM(element)?.state.doc.toString();
      }),
    )
    .toBe("@Brief ");
  await page.screenshot({ path: "target/consolidation/brief-composer-home-20261118.png", animations: "disabled" });
  await expect(page.getByRole("button", { name: "Agent", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Model", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mode", exact: true })).toHaveCount(0);
  await composer.press("End");
  await composer.pressSequentially(" Restore the expired session flow");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^Ticket: expired session/ })).toBeVisible();
  await expect(page.locator('iframe[title="Brief"]')).toHaveCount(0);
  const project = page.getByRole("form", { name: "Choose project", exact: true });
  await project.getByRole("radio", { name: /ABC/ }).click();
  await project.getByRole("button", { name: "Submit", exact: true }).click();
  const clarification = page.getByRole("form", { name: "Where does this happen?", exact: true });
  await clarification.getByRole("radio", { name: /Desktop/ }).click();
  await clarification.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ticket draft", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Reviewed session recovery");
  await expect
    .poll(async () =>
      (await calls(page, "review")).some((call) => (call.args.review as { action: string | null }).action === null),
    )
    .toBe(true);
  await page.reload();
  await expect(page.getByRole("tree", { name: "Project" })).toBeVisible();
  await installFixture(page, true);
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Reviewed session recovery");
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Final reviewed title");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Add keyboard access");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Description", exact: true })).toHaveValue(
    /Keyboard access must also work/,
  );
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Final reviewed title");
  expect(
    (await calls(page, "review")).filter((call) => (call.args.review as { action: string }).action === "create"),
  ).toHaveLength(0);
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Keep this unsent refinement");
  await expect(page.getByRole("button", { name: "Execution route", exact: true })).toContainText(localMachine);
  await expect(
    composer
      .locator("xpath=ancestor::*[@data-agent-composer][1]")
      .getByRole("button", { name: "Execution route", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "target/consolidation/brief-composer-existing-20261118.png", animations: "disabled" });
  await page.getByRole("button", { name: "Execution route", exact: true }).click();
  await page.getByRole("option", { name: "Another environment", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveText("Keep this unsent refinement");
  await expect(page.getByRole("button", { name: "Execution route", exact: true })).toContainText("Another environment");
  await page.getByRole("tab", { name: /^Ticket: expired session/ }).click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveText("Keep this unsent refinement");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("");
  await page.screenshot({ path: "target/takeover/brief-native-chat-review.png", animations: "disabled" });
  await page.getByRole("button", { name: "Create ticket", exact: true }).click();
  await expect(page.getByText("Created ABC-42 from your reviewed draft.", { exact: true })).toBeVisible();
  expect(
    (await calls(page, "review")).filter((call) => (call.args.review as { action: string }).action === "create"),
  ).toHaveLength(1);
  await page.getByRole("button", { name: "Choose repositories", exact: true }).click();
  const repositories = page.getByRole("form", { name: "Choose repositories", exact: true });
  await repositories.getByRole("radio", { name: /team\/app/ }).click();
  await repositories.getByRole("button", { name: "Submit", exact: true }).click();
  expect(
    (await calls(page, "review")).filter((call) => (call.args.review as { action: string }).action === "plan"),
  ).toHaveLength(0);
  await page.getByRole("button", { name: "Plan implementation", exact: true }).click();
  await expect(page.getByText("Implementation plan requested for ABC-42.", { exact: true })).toBeVisible();
  const writes = (await calls(page, "review")).filter((call) =>
    ["create", "plan"].includes((call.args.review as { action: string }).action),
  );
  expect(writes).toHaveLength(2);
  expect(writes.every((call) => call.args.confirmed === true)).toBe(true);
  expect((await calls(page, "send")).every((call) => !Object.hasOwn(call.args, "confirmed"))).toBe(true);
});
