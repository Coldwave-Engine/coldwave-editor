/** Compare is a region over the picture: it takes the focus, Escape shuts it, and the focus goes back. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { EngineCopy } from "@/bindings";
import pin from "../../../e2e/fixtures/studio/two-hands-r251.json";
vi.mock("./layout", () => ({ setStudioLayout: vi.fn() }));
vi.mock("./copies", async () => {
  const { create } = await import("zustand");
  return { useCopies: create(() => ({ copies: [], landing: 0 })) };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ project: "game.toml" })) };
});
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: async (id: string) => {
    const compare = await import("./twoHandsCompare");
    if (id === "studio.twoHands.compare") compare.openTwoHandsComparison();
    if (id === "studio.twoHands.compareClose") compare.closeTwoHandsComparison();
  },
}));
import { useCopies } from "./copies";
import { useGameSaves } from "./gameSaves";
import { useTwoHands } from "./twoHands";
import { closeTwoHandsComparison, openTwoHandsComparison } from "./twoHandsCompare";
import { TwoHandsEvidence } from "./TwoHandsEvidence";
import { TwoHandsControls } from "./TwoHandsControls";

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
const page = () =>
  render(
    <>
      <TwoHandsControls copies={copies} failed busy={false} />
      <button type="button">elsewhere</button>
      <TwoHandsEvidence />
    </>,
  );

it("puts the focus on Close when it opens, shuts on Escape, and gives the focus back to the card", async () => {
  page();
  const more = screen.getByRole("button", { name: "More ways for two hands" });
  fireEvent.click(more);
  const compare = await screen.findByRole("button", { name: "Compare" });
  compare.focus();
  // The menu's button is gone once it is pressed: the focus cannot return to it.
  await act(async () => {
    fireEvent.click(compare);
    await Promise.resolve();
  });
  const close = await screen.findByRole("button", { name: "Close" });
  expect(close).toHaveFocus();
  await act(async () => {
    fireEvent.keyDown(close, { key: "Escape" });
    await Promise.resolve();
  });
  expect(screen.queryByRole("region", { name: "Compare" })).toBeNull();
  expect(more).toHaveFocus();
});
it("gives the focus back to what had it, when that is still there", async () => {
  page();
  const elsewhere = screen.getByRole("button", { name: "elsewhere" });
  elsewhere.focus();
  act(() => openTwoHandsComparison());
  const close = screen.getByRole("button", { name: "Close" });
  expect(close).toHaveFocus();
  await act(async () => {
    fireEvent.click(close);
    await Promise.resolve();
  });
  expect(elsewhere).toHaveFocus();
});
