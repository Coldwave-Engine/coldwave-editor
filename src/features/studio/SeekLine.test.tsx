import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { EngineEditMark, EngineWound } from "@/bindings";
import { tx } from "@/platform/i18n";
import { editWords } from "./editWords";
import { EditsLane, SeekLine } from "./SeekLine";
import { useStudio } from "./store";
import { useWound } from "./scrub";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn(() => Promise.reject(new Error("none"))) }));

const edit: EngineEditMark = {
  step: 186,
  madeBy: "world.set",
  thing: "hero",
  part: "Hero",
  field: "speed",
  value: "48.0",
  held: false,
};
const wound: EngineWound = {
  from: 0,
  start: "keyframe",
  steps: 90,
  ms: 3.2,
  keyframes: [],
  keptTo: 600,
  changed: false,
  editsAfter: 1,
  edits: [edit],
};
beforeEach(() => {
  useStudio.setState({ step: 90, playing: false });
  useWound.setState({ step: 90, wound });
});

it("draws no lane at all when the seek has no edits", () => {
  useWound.setState({ wound: { ...wound, edits: [] } });
  const { container } = render(<EditsLane span={{ from: 0, to: 600 }} />);
  expect(container).toBeEmptyDOMElement();
});

it("names the edits and the missing ones from the same engine marks", () => {
  render(
    <>
      <EditsLane span={{ from: 0, to: 600 }} />
      <SeekLine wound={wound} />
    </>,
  );
  const lane = screen.getByRole("group", { name: "Edits" });
  expect(lane).toHaveTextContent("You · hero speed 48");
  expect(lane.querySelector("[data-edit]")).not.toHaveAttribute("data-held");
  expect(screen.getByTestId("studio-seek-line")).toHaveTextContent(
    "Step 90 restored from the keyframe at 0 · not in it: hero speed 48",
  );
});

it("marks held edits, clips to the span and leaves no lane when the game moves on", () => {
  useWound.setState({
    wound: {
      ...wound,
      edits: [
        { ...edit, held: true },
        { ...edit, step: 800 },
      ],
    },
  });
  const { rerender, container } = render(<EditsLane span={{ from: 0, to: 600 }} />);
  expect(container.querySelectorAll("[data-edit]")).toHaveLength(1);
  expect(container.querySelector("[data-edit]")).toHaveAttribute("data-held", "true");
  useStudio.setState({ playing: true });
  rerender(<EditsLane span={{ from: 0, to: 600 }} />);
  expect(container).toBeEmptyDOMElement();
});

it("words every kind of hand edit without rounding away the engine's number", () => {
  expect(editWords({ ...edit, value: "48.1234" }, tx)).toBe("hero speed 48.1234");
  expect(editWords({ ...edit, madeBy: "world.spawn" }, tx)).toBe("made hero");
  expect(editWords({ ...edit, madeBy: "world.despawn" }, tx)).toBe("took out hero");
  expect(editWords({ ...edit, madeBy: "world.insert" }, tx)).toBe("Hero put on hero");
  expect(editWords({ ...edit, madeBy: "world.remove" }, tx)).toBe("Hero taken off hero");
  expect(editWords({ ...edit, madeBy: "unknown" }, tx)).toBe("an edit by hand");
});
