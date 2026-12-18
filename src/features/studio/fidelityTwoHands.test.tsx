import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { EngineCopy } from "@/bindings";
const mocks = vi.hoisted(() => ({ test: vi.fn(), execute: vi.fn(), seek: vi.fn() }));
vi.mock("./scrub", async (original) => ({ ...(await original<typeof import("./scrub")>()), seekRecorded: mocks.seek }));
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: mocks.execute,
}));
// The picture's tag is read from the store as the tests set it: nothing is asked of an engine here.
vi.mock("./copies", async (original) => ({ ...(await original<typeof import("./copies")>()), readCopies: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  call: (p: unknown) => p,
  commands: { engineCopyTest: mocks.test },
}));
import { compareHands, useTwoHands, useTwoHandsShown } from "./twoHands";
import { CopiesSeen } from "./CopiesSeen";
import { useParty } from "./party";
import { useCopies } from "./copies";
import { useStudio } from "./store";
import { useGameTest } from "./gameTest";
import { TestSlot } from "./TestSlot";
import { TwoHandsCard } from "./TwoHandsCard";
import { TwoHandsLanes } from "./TwoHandsLanes";
import pin from "../../../e2e/fixtures/studio/two-hands-r556.json";
const copies: EngineCopy[] = pin.list.copies.map((c, i) => ({ ...c, hand: i + 1, who: ["Ana", "Bo"][i] }));
beforeEach(() => {
  vi.clearAllMocks();
  useStudio.setState({ project: "game.toml", phase: "ready", step: 0 });
  useCopies.setState({ copies, landing: 0, busy: null });
  useTwoHands.setState({ result: null, busy: false, held: false, error: null });
  useParty.setState({ tab: "inspector", picked: null, hands: null });
  useGameTest.setState({
    result: { passed: true, runs: 1, failed: 0, own: true, line: "passes", said: "passes" } as never,
    running: false,
    failure: null,
  });
  mocks.test.mockImplementation(async (_copy, _says, withCopies) =>
    withCopies.length ? pin.together : { ...pin.alone.lip, said: [{ part: "Player", first_differs: 42 }] },
  );
});
it("a together failure overrides a green own run and moves to the parting step", async () => {
  await compareHands("lip", "thud");
  expect(mocks.test).toHaveBeenCalledTimes(3);
  expect(mocks.seek).toHaveBeenCalledWith(76);
  render(<TestSlot />);
  const status = screen.getByText("Together, the run fails at step 76");
  expect(status.closest("[data-ok]")).toHaveAttribute("data-ok", "false");
  expect(screen.queryByText("The run is the test, and it passes")).toBeNull();
  act(() => useCopies.setState({ landing: 1 }));
  expect(screen.queryByText("Together, the run fails at step 76")).toBeNull();
});
it("has three ways, a continuous finding, a neutral hold and overflow actions", async () => {
  await compareHands("lip", "thud");
  render(<TwoHandsCard rowKey="hand:1">selected hand</TwoHandsCard>);
  expect(screen.getByRole("button", { name: /Land Ana's; Bo builds on it/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Land Bo's; send Ana's back/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Hold both and look/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Test together" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
  expect(screen.getByTestId("two-hands-finding")).toHaveTextContent(/Together, at step 76.*last written by/);
  expect(screen.getByTestId("two-hands-finding")).not.toHaveTextContent("where it did not say");
  fireEvent.click(screen.getByRole("button", { name: "More ways for two hands" }));
  fireEvent.click(await screen.findByRole("button", { name: "Compare" }));
  expect(mocks.execute).toHaveBeenCalledWith("studio.twoHands.compare");
  act(() => useTwoHands.setState({ held: true }));
  expect(screen.getByText("Held")).not.toHaveAttribute("data-state", "held");
});
it("puts reported histories on a value lane and uses sentence case for marks", async () => {
  await compareHands("lip", "thud");
  const { container } = render(<TwoHandsLanes span={{ from: 0, to: 360 }} />);
  expect(screen.getByLabelText("Value history").querySelectorAll("polyline")).toHaveLength(3);
  expect(container.querySelector('[data-row="two-hands-values"]')).toHaveTextContent("player.Player.vy");
  expect(screen.getAllByText("passes at step 360")).toHaveLength(2);
  expect(screen.getByText("step 76: fails")).toBeVisible();
  expect(container.querySelectorAll('[data-start="true"]').length).toBeGreaterThan(0);
  // What each line ends on is said beside it: the two alone runs agree, so they share a label.
  const ends = [...container.querySelectorAll('[data-row="two-hands-values"] [data-together]')].filter(
    (el) => el.tagName === "SPAN",
  ) as HTMLElement[];
  expect(ends.map((el) => el.textContent)).toEqual(["alone, each: 590", "together: 586"]);
  // 590 and 586 stand half a pixel apart on a scale from 0: the labels keep a line each.
  expect(parseFloat(ends[1]!.style.top) - parseFloat(ends[0]!.style.top)).toBeGreaterThanOrEqual(16);
});
it("says over the picture which game the test played, and that the picture is not it", async () => {
  await compareHands("lip", "thud");
  render(<CopiesSeen />);
  expect(screen.getByTestId("copies-pill")).toHaveTextContent(
    "Together what has landed + Ana's lip + Bo's thud · step 76 · the picture is your game as landed",
  );
  expect(screen.getByRole("radiogroup", { name: "What the picture shows" })).toBeVisible();
  act(() => useCopies.setState({ landing: 1 }));
  expect(screen.getByTestId("copies-pill")).toHaveTextContent("Your game as landed");
});
it("gives the timeline to the test lanes only while the card of one of the two hands is shown", async () => {
  await compareHands("lip", "thud");
  const { result } = renderHook(() => useTwoHandsShown());
  expect(result.current).toBeNull();
  act(() => useParty.setState({ tab: "party", picked: "hand:2" }));
  expect(result.current?.copies.map((c) => c.copy)).toEqual(["lip", "thud"]);
  act(() => useParty.setState({ picked: "hand:7" }));
  expect(result.current).toBeNull();
  act(() => useParty.setState({ tab: "inspector", picked: "hand:1" }));
  expect(result.current).toBeNull();
});
