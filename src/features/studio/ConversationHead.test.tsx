// @vitest-environment jsdom
/** The conversation's head: the agents on the game by name, the open one's state, everyone. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEntry, AgentProvider, AgentStatus, AgentTask } from "@/bindings";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn(() => Promise.reject(new Error("none"))) }));

import { useAgents } from "@/features/agents/store";
import { setChromeFilter } from "@/workbench/chromeFilter";
import { clockOf, ConversationEnd, ConversationHead } from "./ConversationHead";

/** The head as the window draws it: the names at the left, the rest at the right end. */
const Head = () => (
  <>
    <ConversationHead />
    <ConversationEnd />
  </>
);

const NOW = 1_800_000_000_000;

const provider = (id: string, name: string) => ({ id, name }) as AgentProvider;
const task = (id: string, provider: string, status: AgentStatus, title: string) =>
  ({ id, provider, status, title, model: null }) as unknown as AgentTask;

let removeFilter: () => void;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  removeFilter = setChromeFilter({
    conversation: { newTitle: "", prompt: "", titleMenu: "Conversation", scope: false },
  });
  useAgents.setState({
    providers: [provider("claude", "Claude"), provider("codex", "Codex")],
    tasks: new Map(),
    entries: new Map(),
    docked: null,
    homeOpen: true,
    draft: { ...useAgents.getState().draft, provider: "claude" },
  });
});

afterEach(() => {
  cleanup();
  removeFilter();
  vi.useRealTimers();
});

const agents = () =>
  [...screen.getByRole("group", { name: "Agents on this game" }).querySelectorAll("button")].map((b) => [
    b.textContent,
    b.getAttribute("aria-pressed"),
  ]);

it("on a new conversation names the agent it will be with, and says no state", () => {
  render(<Head />);
  expect(agents()).toEqual([["Claude", "true"]]);
  expect(screen.queryByRole("status")).toBeNull();
  // An agent the editor does not know by name is "Agent", never its id.
  act(() => useAgents.setState({ draft: { ...useAgents.getState().draft, provider: "someone" } }));
  expect(agents()).toEqual([["Agent", "true"]]);
});

it("names the agents at work on the game, the one that waits for you says so, and the open one's state counts up", () => {
  useAgents.setState({
    tasks: new Map([
      ["a", task("a", "claude", "running", "Keep the ball inside")],
      ["b", task("b", "codex", "needsInput", "A body for the crate")],
      ["c", task("c", "codex", "ready", "An earlier one")],
    ]),
    entries: new Map([["a", [{ type: "user", text: "Keep the ball inside", attachments: [], sentMs: NOW - 42_000 }]]]),
    docked: "a",
    homeOpen: false,
  } as never);
  render(<Head />);
  // The open one pressed, then the one at work that waits; the finished one is in everyone's menu.
  // Each by the name it goes by, numbered in the order they started, and what runs underneath it.
  expect(agents()).toEqual([
    ["Frost · Claude · model not said", "true"],
    ["Frost 2 · Codex · model not said · needs you", "false"],
  ]);
  expect(screen.getByRole("status").textContent).toBe("Working · 0:42");
  act(() => vi.advanceTimersByTime(18_000));
  expect(screen.getByRole("status").textContent).toBe("Working · 1:00");

  // Its turn ended: done. Another wait for an answer: needs you.
  act(() => useAgents.setState((s) => ({ tasks: new Map(s.tasks).set("a", task("a", "claude", "ready", "")) })));
  expect(screen.getByRole("status").textContent).toBe("Done");
  // Done says how long the turn took, from the request to its end (agents frame 2: "Done · 1:48").
  act(() =>
    useAgents.setState((s) => ({
      entries: new Map(s.entries).set("a", [
        { type: "user", text: "Keep the ball inside", attachments: [], sentMs: NOW - 120_000, doneMs: NOW - 12_000 },
      ]),
    })),
  );
  expect(screen.getByRole("status").textContent).toBe("Done · 1:48");
  act(() => useAgents.setState((s) => ({ tasks: new Map(s.tasks).set("a", task("a", "claude", "needsInput", "")) })));
  expect(screen.getByRole("status").textContent).toBe("Needs you");
  // Two asks wait (a question and a permission; one answered earlier does not count): it says how many.
  const ask = (id: string, type: "question" | "permission", chosen: string | null) =>
    ({ type, id, chosen, options: [], questions: [] }) as unknown as AgentEntry;
  act(() =>
    useAgents.setState((s) => ({
      entries: new Map(s.entries).set("a", [
        ask("q1", "question", null),
        ask("p1", "permission", "Allow once"),
        ask("p2", "permission", null),
      ]),
    })),
  );
  expect(screen.getByRole("status").textContent).toBe("Needs you · 2");
});

it("opens everyone on the game: a new conversation and the earlier ones", () => {
  useAgents.setState({
    tasks: new Map([["c", task("c", "codex", "ready", "An earlier one")]]),
    docked: "c",
    homeOpen: false,
  });
  render(<Head />);
  fireEvent.click(screen.getByRole("button", { name: "Everyone working on this game" }));
  const menu = screen.getByRole("menu", { name: "Everyone working on this game" }).textContent ?? "";
  // A new one first, then the earlier ones (all of them is an action of the app, in the e2e test).
  const at = (text: string) => menu.indexOf(text);
  expect(at("New conversation")).toBe(0);
  expect(at("An earlier one")).toBeGreaterThan(0);
});

it("tells the time of a request as a clock", () => {
  expect([0, 42_000, 60_000, 725_000, 3_729_000].map(clockOf)).toEqual(["0:00", "0:42", "1:00", "12:05", "1:02:09"]);
});
