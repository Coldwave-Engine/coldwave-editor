import { expect, it } from "vitest";
import { acceptEvent, eventGroup, parseEvent, projectEvents } from "./chatEvents";
it("keeps independent unkeyed messages and applies the provider's tool status", () => {
  const group = eventGroup("shift", "Shift");
  for (const frame of [
    { id: 1, event: { kind: "text", text: "first" } },
    { id: 2, event: { kind: "text", text: "second" } },
    { id: 3, event: { kind: "tool", tool: { call_id: "one", name: "read", status: "completed", output: "done" } } },
  ])
    acceptEvent(group, parseEvent(frame));
  expect(projectEvents([group], "alice").entries).toMatchObject([
    { type: "agent", text: "first" },
    { type: "agent", text: "second" },
    { type: "tool", status: "completed", output: "done" },
  ]);
});
