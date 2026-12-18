import { afterEach, expect, it } from "vitest";
import type { AgentTask } from "@/bindings";
import { sessionTooltip } from "./sessionTooltip";
import { useAgents } from "./store";

const original = useAgents.getState();
afterEach(() => useAgents.setState(original, true));
const input = { kind: "agent-session", key: "conversation", data: { task: "conversation" } };
const task = { id: "conversation", title: "HAL", status: "ready" } as AgentTask;
function setup(kind: "member" | "task") {
  useAgents.setState({
    tasks: new Map([[task.id, task]]),
    conversationTargets: new Map([[task.id, { providerId: "test", kind, id: "HAL", root: "/project" }]]),
    conversationSnapshots: new Map([
      [
        task.id,
        {
          task,
          entries: [],
          canSend: true,
          subtitle: "Product Ads · Backend reviewer",
          avatarDataUrl: "cached-avatar",
        },
      ],
    ]),
  });
}
it("uses cached member identity and context without expanding the compact tab name", () => {
  setup("member");
  expect(sessionTooltip(input)).toEqual({
    title: "HAL",
    badge: "Virtual member",
    description: "Product Ads · Backend reviewer",
    image: "cached-avatar",
  });
  expect(useAgents.getState().tasks.get(task.id)?.title).toBe("HAL");
  useAgents.setState({ conversationSnapshots: new Map() });
  expect(sessionTooltip(input)).toEqual({
    title: "HAL",
    badge: "Virtual member",
    description: undefined,
    image: undefined,
  });
});
it("shows a task's full title and actual state without member metadata", () => {
  setup("task");
  const title = "Review the full collector implementation and verify existing behavior";
  useAgents.setState({ tasks: new Map([[task.id, { ...task, title, status: "running" }]]) });
  expect(sessionTooltip(input)).toEqual({ title, badge: "Task", description: "Running", image: undefined });
});
it("leaves ordinary local editor tooltips unchanged", () => {
  expect(sessionTooltip(input)).toBeUndefined();
});
