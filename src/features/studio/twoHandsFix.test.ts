import { beforeEach, expect, it, vi } from "vitest";
import type { AgentTask, EngineCopy } from "@/bindings";
import pin from "../../../e2e/fixtures/studio/two-hands-r251.json";
const mocks = vi.hoisted(() => ({ give: vi.fn(), send: vi.fn() }));
vi.mock("@/features/agents/store", async () => {
  const { create } = await import("zustand");
  return { useAgents: create(() => ({ tasks: new Map() })), resendMessage: mocks.send };
});
vi.mock("./copies", async () => {
  const { create } = await import("zustand");
  return { useCopies: create(() => ({ copies: [], landing: 0, busy: null, said: {} })), giveCopy: mocks.give };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ project: "game.toml" })) };
});

import { fixMessage, fixUnavailable, askTwoHandsFix } from "./twoHandsFix";
import { useAgents } from "@/features/agents/store";
import { useCopies } from "./copies";
import { useGameSaves } from "./gameSaves";
import { useParty } from "./party";
import { useTwoHands } from "./twoHands";
const listed = pin.list.copies.map((c, i) => ({ ...c, hand: i + 1, who: ["Ana", "Bo"][i] })) as EngineCopy[];
const copies: [EngineCopy, EngineCopy] = [listed[0]!, listed[1]!];
const result = { copies, alone: [pin.alone.lip, pin.alone.thud], together: pin.together };
const task = (status: AgentTask["status"]) => ({ id: "a", status }) as AgentTask;
beforeEach(() => {
  vi.clearAllMocks();
  useCopies.setState({ copies, landing: 0, busy: null, said: {} });
  useParty.setState({ hands: [{ hand: 1, who: "Ana", kind: "agent", tag: "a" }] });
  useAgents.setState({ tasks: new Map([["a", task("ready")]]) });
  const signature = JSON.stringify([
    "game.toml",
    0,
    useGameSaves.getState().changes,
    copies.map((c) => [c.copy, c.base, c.last_change, c.files, c.says, c.state]),
  ]);
  useTwoHands.setState({
    result: { ...result, alone: [pin.alone.lip, pin.alone.thud], signature },
    busy: false,
    error: null,
  });
  mocks.give.mockImplementation(async () =>
    useCopies.setState({ said: { lip: { state: "done", what: "give", word: "Handed over", short: "", why: null } } }),
  );
});
it("uses the card's two changes, finding and last writer verbatim in the fix request", () => {
  expect(fixMessage(result, "Ana")).toBe(
    [
      "Ana, fix these two changes so they pass together.",
      "Ana: A lip on the ledge, 4 px",
      "Bo: The hero falls faster by the ledge",
      "Together: at step 76 player.Player.vy is 586.0 and was 590.0",
      "Last written by script demo.luau:52 in move, called from demo.luau:71 in step",
    ].join("\n"),
  );
});
it.each(["starting", "running", "needsInput"] as const)("disables a %s agent with the reason", (status) => {
  expect(fixUnavailable(copies[0], task(status))).toBe("Ana is mid-turn.");
});
it("allows a ready agent and explains a missing conversation or busy copy", () => {
  expect(fixUnavailable(copies[0], task("ready"))).toBeNull();
  expect(fixUnavailable(copies[0], undefined)).toBe("No conversation for Ana in this editor.");
  expect(fixUnavailable({ ...copies[0], busy: true }, task("ready"))).toBe("Ana's copy is busy.");
});
it("hands over before sending to the exact named task", async () => {
  await askTwoHandsFix("lip");
  expect(mocks.give).toHaveBeenCalledWith(copies[0], "a", "Ana");
  expect(mocks.send).toHaveBeenCalledWith("a", fixMessage(result, "Ana"));
  expect(mocks.give.mock.invocationCallOrder[0]).toBeLessThan(mocks.send.mock.invocationCallOrder[0]!);
});
it("rechecks a turn that starts during hand-over and does not queue the message", async () => {
  mocks.give.mockImplementation(async () => {
    useAgents.setState({ tasks: new Map([["a", task("running")]]) });
    useCopies.setState({ said: { lip: { state: "done", what: "give", word: "Handed over", short: "", why: null } } });
  });
  await askTwoHandsFix("lip");
  expect(mocks.send).not.toHaveBeenCalled();
  expect(useTwoHands.getState().error).toBe("Ana is mid-turn.");
});
it("does not send after a refused hand-over or from stale evidence", async () => {
  mocks.give.mockResolvedValue(undefined);
  await askTwoHandsFix("lip");
  expect(mocks.send).not.toHaveBeenCalled();
  useCopies.setState({ landing: 1 });
  mocks.give.mockClear();
  await askTwoHandsFix("lip");
  expect(mocks.give).not.toHaveBeenCalled();
});
