import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { EngineCopy } from "@/bindings";
import pin from "../../../e2e/fixtures/studio/two-hands-r251.json";
const mocks = vi.hoisted(() => ({ layout: vi.fn() }));
vi.mock("./layout", () => ({ setStudioLayout: mocks.layout }));
vi.mock("./copies", async () => {
  const { create } = await import("zustand");
  return { useCopies: create(() => ({ copies: [], landing: 0 })) };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ project: "game.toml" })) };
});
import { useCopies } from "./copies";
import { useGameSaves } from "./gameSaves";
import { useTwoHands } from "./twoHands";
import { openTwoHandsComparison, closeTwoHandsComparison } from "./twoHandsCompare";
import { TwoHandsEvidence } from "./TwoHandsEvidence";
const listed = pin.list.copies.map((c, i) => ({ ...c, who: ["Ana", "Bo"][i] })) as EngineCopy[];
const copies: [EngineCopy, EngineCopy] = [listed[0]!, listed[1]!];
beforeEach(() => {
  closeTwoHandsComparison();
  useCopies.setState({ copies, landing: 0 });
  const signature = JSON.stringify([
    "game.toml",
    0,
    useGameSaves.getState().changes,
    copies.map((c) => [c.copy, c.base, c.last_change, c.files, c.says, c.state]),
  ]);
  useTwoHands.setState({
    result: { copies, alone: [pin.alone.lip, pin.alone.thud], together: pin.together, signature },
    busy: false,
  });
});
it("opens the three test answers at the reported step and marks only the known value", () => {
  openTwoHandsComparison();
  const { container } = render(<TwoHandsEvidence />);
  expect(mocks.layout).toHaveBeenCalledWith("studio");
  expect(screen.getByText("First difference at step 76")).toBeVisible();
  expect(screen.getByRole("region", { name: "Ana's alone" })).toHaveTextContent("passes alone");
  expect(screen.getByRole("region", { name: "Bo's alone" })).toHaveTextContent(
    "Value at the differing step not known.",
  );
  expect(container.querySelector("mark")).toHaveTextContent("586.0");
  expect(container.querySelector("img, canvas")).toBeNull();
  expect(container).toHaveTextContent("Pictures and value history for these test runs are not known.");
  expect(container).toHaveTextContent("does not identify either hand's value alone");
  act(() => closeTwoHandsComparison());
  expect(screen.queryByRole("region", { name: "Compare" })).toBeNull();
});
it("drops the comparison when a landing invalidates its evidence", () => {
  openTwoHandsComparison();
  render(<TwoHandsEvidence />);
  act(() => useCopies.setState({ landing: 1 }));
  expect(screen.queryByRole("region", { name: "Compare" })).toBeNull();
  openTwoHandsComparison();
  expect(screen.queryByRole("region", { name: "Compare" })).toBeNull();
});
