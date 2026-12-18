import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { AgentTask, EngineCopy } from "@/bindings";
const mocks = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("@/platform/actions", () => ({ executeAction: mocks.execute }));
vi.mock("@/features/agents/store", async () => {
  const { create } = await import("zustand");
  return { useAgents: create(() => ({ tasks: new Map() })), resendMessage: vi.fn() };
});

vi.mock("./copies", async () => {
  const { create } = await import("zustand");
  return { useCopies: create(() => ({ copies: [] })), giveCopy: vi.fn() };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ project: null })) };
});
import { useAgents } from "@/features/agents/store";
import { useParty } from "./party";
import { TwoHandsControls } from "./TwoHandsControls";
it("names both agents and reacts to a mid-turn status with a disabled button and its reason", () => {
  useParty.setState({
    hands: [
      { hand: 1, who: "Ana", kind: "agent", tag: "a" },
      { hand: 2, who: "Bo", kind: "agent", tag: "b" },
    ],
  });
  const ana = { id: "a", status: "running" } as AgentTask;
  const bo = { id: "b", status: "ready" } as AgentTask;
  useAgents.setState({
    tasks: new Map([
      ["a", ana],
      ["b", bo],
    ]),
  });
  const copies = [
    { copy: "lip", who: "Ana", hand: 1 },
    { copy: "thud", who: "Bo", hand: 2 },
  ] as EngineCopy[];
  render(<TwoHandsControls copies={copies} failed busy={false} />);
  fireEvent.click(screen.getByRole("button", { name: "More ways for two hands" }));
  const ask = screen.getByRole("button", { name: "Ask Ana to fix" });
  expect(ask).toBeDisabled();
  expect(ask).toHaveAttribute("title", "Ana is mid-turn.");
  expect(screen.getByRole("button", { name: "Ask Bo to fix" })).toBeEnabled();
  act(() =>
    useAgents.setState({
      tasks: new Map([
        ["a", { ...ana, status: "ready" }],
        ["b", bo],
      ]),
    }),
  );
  expect(ask).toBeEnabled();
  fireEvent.click(ask);
  expect(mocks.execute).toHaveBeenCalledWith("studio.twoHands.fix", "lip");
  fireEvent.click(screen.getByRole("button", { name: "More ways for two hands" }));
  fireEvent.click(screen.getByRole("button", { name: "Compare" }));
  expect(mocks.execute).toHaveBeenCalledWith("studio.twoHands.compare");
});
