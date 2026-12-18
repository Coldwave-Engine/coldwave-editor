import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AgentTask, EngineCopy } from "@/bindings";
import pin from "../../../e2e/fixtures/studio/two-hands-r251.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), give: vi.fn(), test: vi.fn(), send: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  call: (p: unknown) => p,
  commands: {
    engineCopies: mocks.list,
    engineCopyLanded: () => ({ landing: 0, entries: [] }),
    engineCopyGive: mocks.give,
    engineCopyTest: mocks.test,
  },
}));
vi.mock("@/features/agents/store", async () => {
  const { create } = await import("zustand");
  return { useAgents: create(() => ({ tasks: new Map() })), resendMessage: mocks.send };
});
vi.mock("./layout", () => ({ setStudioLayout: vi.fn() }));

import { useAgents } from "@/features/agents/store";
import { readCopies, useCopies } from "./copies";
import { useParty } from "./party";
import { useStudio } from "./store";
import { compareHands, currentTwoHands, useTwoHands } from "./twoHands";
import { closeTwoHandsComparison, openTwoHandsComparison } from "./twoHandsCompare";
import { TwoHandsEvidence } from "./TwoHandsEvidence";
import { askTwoHandsFix } from "./twoHandsFix";

const copies = pin.list.copies.map((c, i) => ({ ...c, hand: i + 1, who: ["Ana", "Bo"][i] })) as EngineCopy[];
beforeEach(async () => {
  vi.resetAllMocks();
  closeTwoHandsComparison();
  useStudio.setState({ project: "game.toml" });
  useCopies.setState({ copies, landing: 0, busy: null, said: {} });
  useTwoHands.setState({ result: null, busy: false, error: null });
  useParty.setState({ hands: [{ hand: 1, who: "Ana", kind: "agent", tag: "a" }] });
  useAgents.setState({ tasks: new Map([["a", { id: "a", status: "ready" } as AgentTask]]) });
  mocks.list.mockImplementation(() => ({ ...pin.list, copies: structuredClone(copies) }));
  mocks.test.mockImplementation((copy: "lip" | "thud", _says: string[], withCopies: string[]) =>
    withCopies.length ? pin.together : pin.alone[copy],
  );
  await compareHands("lip", "thud");
});

it("keeps Compare open across an unchanged copy-list refresh", async () => {
  openTwoHandsComparison();
  render(<TwoHandsEvidence />);
  await act(() => readCopies());
  expect(screen.getByRole("region", { name: "Compare" })).toBeVisible();
});

it.each(["landing", "project", "copy"] as const)(
  "closes Compare permanently when the %s changes, even if a refresh restores the old signature",
  async (what) => {
    openTwoHandsComparison();
    render(<TwoHandsEvidence />);
    await act(async () => {
      if (what === "landing") useCopies.setState({ landing: 1 });
      if (what === "project") {
        useStudio.setState({ project: "other.toml" });
        useStudio.setState({ project: "game.toml" });
      }
      if (what === "copy")
        useCopies.setState({ copies: copies.map((c) => ({ ...c, last_change: { ...c.last_change, n: 999 } })) });
      // Party refreshes the list; the browser fixture still answers with landing 0.
      await readCopies();
    });
    expect(screen.queryByRole("region", { name: "Compare" })).toBeNull();
    expect(currentTwoHands()).toBeNull();
    act(() => openTwoHandsComparison());
    expect(screen.queryByRole("region", { name: "Compare" })).toBeNull();
    await act(() => compareHands("lip", "thud"));
    expect(currentTwoHands()).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Compare" })).toBeNull();
    act(() => openTwoHandsComparison());
    expect(screen.getByRole("region", { name: "Compare" })).toBeVisible();
  },
);

it("does not hand over or send stale evidence after a refresh restores its landing", async () => {
  useCopies.setState({ landing: 1 });
  await readCopies();
  await askTwoHandsFix("lip");
  expect(mocks.give).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it("does not send if the landing changes during the real hand-over's refresh", async () => {
  mocks.give.mockImplementation(() => useCopies.setState({ landing: 1 }));
  await askTwoHandsFix("lip");
  expect(mocks.give).toHaveBeenCalledWith("lip", "a");
  expect(mocks.list).toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(useTwoHands.getState().error).toBe("The two changes moved on. Test them together again.");
});

it("does not send an earlier finding if another current result replaces it during hand-over", async () => {
  mocks.give.mockImplementation(() => {
    const result = currentTwoHands()!;
    useTwoHands.setState({ result: { ...result, together: { passes: true } } });
  });
  await askTwoHandsFix("lip");
  expect(mocks.send).not.toHaveBeenCalled();
  expect(useTwoHands.getState().error).toBe("The two changes moved on. Test them together again.");
});
