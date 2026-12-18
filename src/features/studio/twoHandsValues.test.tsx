import { render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { EngineCopy } from "@/bindings";
import pin from "../../../e2e/fixtures/studio/two-hands-r556.json";
vi.mock("./layout", () => ({ setStudioLayout: vi.fn() }));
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
import { comparisonValue, closeTwoHandsComparison, openTwoHandsComparison } from "./twoHandsCompare";
import { TwoHandsLanes } from "./TwoHandsLanes";
import { TwoHandsEvidence } from "./TwoHandsEvidence";
import { fixMessage } from "./twoHandsFix";
import own from "./TwoHandsEvidence.module.css";
const listed = pin.list.copies.map((c, i) => ({ ...c, who: ["Ana", "Bo"][i] })) as EngineCopy[];
const copies: [EngineCopy, EngineCopy] = [listed[0]!, listed[1]!];
let together = structuredClone(pin.together);
beforeEach(() => {
  closeTwoHandsComparison();
  together = structuredClone(pin.together);
  useCopies.setState({ copies, landing: 0 });
});
function show() {
  const signature = JSON.stringify([
    "game.toml",
    0,
    useGameSaves.getState().changes,
    copies.map((c) => [c.copy, c.base, c.last_change, c.files, c.says, c.state]),
  ]);
  useTwoHands.setState({
    result: { copies, alone: [pin.alone.lip, pin.alone.thud], together, signature },
    busy: false,
  });
  openTwoHandsComparison();
  return render(
    <>
      <TwoHandsEvidence />
      <TwoHandsLanes span={{ from: 0, to: 360 }} />
    </>,
  );
}
it("uses ordinary values for both passing alone runs and a failing value only for together", () => {
  show();
  for (const who of ["Ana's alone", "Bo's alone", "Together"]) {
    const value = screen.getByRole("region", { name: who }).querySelector("mark");
    expect(value).toHaveClass(own.value!);
    if (who === "Together") expect(value).toHaveClass(own.failed!);
    else expect(value).not.toHaveClass(own.failed!);
  }
});
it("shows each recorded value, five samples and its own last writer without claiming pictures", () => {
  const { container } = show();
  for (const [who, value, line] of [
    ["Ana's alone", "590", "51"],
    ["Bo's alone", "590", "52"],
    ["Together", "586"],
  ]) {
    const column = screen.getByRole("region", { name: who });
    expect(column.querySelector("[data-differing-value] mark")).toHaveTextContent(value!);
    expect(within(column).queryByLabelText("Value history")).toBeNull();
    if (line) expect(column).toHaveTextContent(`demo.luau:${line}`);
  }
  expect(container).not.toHaveTextContent("Value at the differing step not known.");
  expect(container).not.toHaveTextContent("Pictures and value history");
  expect(container).toHaveTextContent("Pictures for these test runs are not known.");
  expect(screen.getByLabelText("Value history").querySelectorAll("polyline")).toHaveLength(3);
});
it("matches copies by identity even when ordered differently and never borrows the reference", () => {
  together.differs.comparison.alone.reverse();
  together.differs.comparison.alone.find((c) => c.copy === "lip")!.value = 123;
  together.differs.was = "999";
  show();
  expect(screen.getByRole("region", { name: "Ana's alone" }).querySelector("mark")).toHaveTextContent("123");
  expect(screen.getByRole("region", { name: "Bo's alone" }).querySelector("mark")).toHaveTextContent("590");
  const note = fixMessage({ copies, together }, "Ana");
  expect(note).toContain("Ana's alone: player.Player.vy = 123 at step 76");
  expect(note).toContain("Bo's alone: player.Player.vy = 590 at step 76");
  expect(note).toContain("Together: player.Player.vy = 586 at step 76");
});
it("distinguishes absent fields from unavailable runs and missing writers or samples", () => {
  const alone = together.differs.comparison.alone;
  Object.assign(alone[0]!, { present: false, value: null, writer: null, samples: [] });
  Object.assign(alone[1]!, {
    present: null,
    value: null,
    writer: null,
    samples: [],
    error: "The recording ends before step 76.",
  });
  show();
  const ana = screen.getByRole("region", { name: "Ana's alone" });
  expect(ana).toHaveTextContent("Not present");
  expect(ana).toHaveTextContent("Last writer not known.");
  expect(ana).not.toHaveTextContent("Value at the differing step not known.");
  expect(screen.getByLabelText("Value history").querySelectorAll("polyline")).toHaveLength(1);
  const bo = screen.getByRole("region", { name: "Bo's alone" });
  expect(bo).toHaveTextContent("Value at the differing step not known.");
  expect(bo).toHaveTextContent("The recording ends before step 76.");
});

it("keeps zero, false and text distinct from absent or unavailable values", () => {
  expect(comparisonValue({ present: true, value: 0 })).toBe("0");
  expect(comparisonValue({ present: true, value: -0 })).toBe("-0");
  expect(comparisonValue({ present: true, value: false })).toBe("false");
  expect(comparisonValue({ present: true, value: "0" })).toBe('"0"');
  expect(comparisonValue({ present: false, value: null })).toBe("Not present");
  expect(comparisonValue({ present: null, value: null })).toBe("Not known");
});
it("does not invent earlier steps or use another copy's value when a run is missing", () => {
  together.differs.step = 0;
  const comparison = together.differs.comparison;
  comparison.from = comparison.to = 0;
  comparison.alone = comparison.alone.filter((run) => run.copy === "lip");
  comparison.alone[0]!.samples = [{ ...comparison.alone[0]!.samples[0]!, step: 0 }];
  show();
  const ana = screen.getByRole("region", { name: "Ana's alone" });
  expect(within(ana).queryByLabelText("Value history")).toBeNull();
  expect(screen.getByLabelText("Value history").querySelector('[data-run="0"]')).toHaveAttribute("points", "0,84");
  expect(screen.getByRole("region", { name: "Bo's alone" })).toHaveTextContent(
    "Value at the differing step not known.",
  );
});
