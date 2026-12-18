// @vitest-environment jsdom
/** A folded turn's line where the layout counts work in steps: "4 steps · 0:42". */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentEntry } from "@/bindings";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn(() => Promise.reject(new Error("none"))) }));

import { setChromeFilter } from "@/workbench/chromeFilter";
import { TurnFold, turnClock } from "./ProcessRows";

const step = (title: string): AgentEntry => ({
  type: "tool",
  id: title,
  title,
  kind: "edit",
  status: "completed",
  locations: [],
  output: null,
  diffs: [],
});
const entries: AgentEntry[] = [
  { type: "user", text: "Keep the ball inside", attachments: [], sentMs: 1_000, doneMs: 43_000 },
  step("Played the run"),
  step("Asked why"),
  step("Changed ball.luau"),
  step("Gave crate_a a body"),
  { type: "agent", text: "Done: the ball bounces at the edge." },
];
const fold = (doneMs: number | null) => (
  <TurnFold
    row={{ kind: "turn", index: 1, turn: { user: 0, reply: 5, sentMs: 1_000, doneMs }, rows: [] }}
    entries={entries}
    offset={0}
  />
);

afterEach(cleanup);

it("counts a finished turn's work in steps and its time as a clock", () => {
  const off = setChromeFilter({
    conversation: { newTitle: "", prompt: "", scope: false, foldRequests: true, foldSteps: true },
  });
  render(fold(43_000));
  expect(screen.getByText("4 steps · 0:42")).toBeTruthy();
  cleanup();
  // While the agent works there is no time yet: the head says how long it has worked.
  render(fold(null));
  expect(screen.getByText("4 steps")).toBeTruthy();
  off();
});

it("keeps upstream's line where the layout does not ask for steps", () => {
  render(fold(43_000));
  expect(screen.queryByText(/steps/)).toBeNull();
});

it("tells a turn's time as a clock", () => {
  expect([0, 42_000, 725_000, 3_729_000].map(turnClock)).toEqual(["0:00", "0:42", "12:05", "1:02:09"]);
});
