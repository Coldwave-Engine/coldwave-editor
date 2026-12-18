// @vitest-environment jsdom
/**
 * A layout that draws only its frame (the chrome filter's `framed`) shows nothing a
 * conversation offers beyond it: no count of compressions under the composer, no Skills entry
 * on the page a new conversation starts from (a conversation has Skills, drawn calm) and no
 * strip of pictures under a tool's row. A conversation's menu
 * offers no window of its own in any layout, which is all the frame asks of it.
 */
import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { AgentTask } from "@/bindings";
import { setChromeFilter } from "@/workbench/chromeFilter";
import { SessionStatus } from "./session/SessionStatus";
import { ToolImages } from "./session/ToolImages";
import { taskMenu } from "./taskActions";

const FRAMED = { framed: true };

const task = {
  projectRoot: null,
  id: "t1",
  title: "Keep the ball inside",
  provider: "claude",
  model: null,
  status: "ready",
  isolation: "local",
  cwd: "/games/ballast",
  branch: null,
  base: null,
  baseCommit: null,
  error: null,
  createdMs: 1,
  updatedMs: 2,
  config: [],
  commands: [],
  usage: null,
  queue: [],
  capabilities: {},
  resetsMs: null,
  retry: null,
  background: [],
  mcpOverrides: {},
  skillOverrides: {},
  stats: { compressions: 2 },
} as unknown as AgentTask;

const status = () =>
  render(
    <SessionStatus
      task={task}
      head={null}
      changes={null}
      commits={[]}
      effortAnnouncement={null}
      onOpenChanges={() => {}}
    />,
  );

afterEach(cleanup);

it("says how often the agent compressed the conversation, but not in a framed layout", () => {
  status();
  expect(screen.getByText("compressed ×2")).toBeTruthy();
  cleanup();
  const off = setChromeFilter(FRAMED);
  status();
  expect(screen.queryByText("compressed ×2")).toBeNull();
  off();
});

it("shows a tool's pictures under its row, but not in a framed layout", () => {
  const strip = () => render(<ToolImages images={[{ mimeType: "image/png", data: "AAAA", name: "shot.png" }]} />);
  strip();
  expect(screen.getByAltText("shot.png")).toBeTruthy();
  cleanup();
  const off = setChromeFilter(FRAMED);
  strip();
  expect(screen.queryByAltText("shot.png")).toBeNull();
  off();
});

it("offers no window of its own on a conversation's menu, framed or not", () => {
  const offered = () => taskMenu([task]).some((item) => "action" in item && item.action === "agents.moveToNewWindow");
  expect(taskMenu([task]).length).toBeGreaterThan(0);
  expect(offered()).toBe(false);
  const off = setChromeFilter(FRAMED);
  expect(offered()).toBe(false);
  off();
});

it("has no Skills entry on the page a new conversation starts from in a framed layout, and one in a conversation", () => {
  // Both composers are too wide to draw here; the browser tests of the column and of Skills open the menu.
  const home = readFileSync("src/features/agents/HomeEditor.tsx", "utf8");
  expect(home).toMatch(/onOpenSkills=\{[^}]*!framed[^}]*\}/);
  expect(home).toMatch(/\.\.\.\(framed\s*\?\s*\[\]/);
  // A game's conversation offers Skills, drawn calm (SkillsCalm.tsx).
  const session = readFileSync("src/features/agents/session/SessionComposer.tsx", "utf8");
  expect(session).not.toMatch(/framed/);
});
