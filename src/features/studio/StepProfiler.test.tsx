// @vitest-environment jsdom
/** The Profiler's words where no step is shown: said to be so only when it is. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn(() => Promise.reject(new Error("none"))) }));

import { useStepCost } from "./stepCost";
import { StepProfiler } from "./StepProfiler";
import { useStudio } from "./store";

const NOTHING = /Nothing has run yet/;

afterEach(() => {
  cleanup();
  useStepCost.setState({ engine: "unknown", worst: [], shown: null });
  useStudio.setState({ step: 0 });
});

it("says nothing has run only while nothing has, and not beside the worst steps of a run", () => {
  useStudio.setState({ step: 0 });
  useStepCost.setState({ engine: "answers", worst: [], shown: null });
  render(<StepProfiler />);
  expect(screen.getByText(NOTHING)).toBeTruthy();
  cleanup();
  // Back at step 0 after a run: the engine has listed its worst steps.
  useStepCost.setState({
    worst: [
      { step: 199, ms: 6.2, script: null, replayed: false },
      { step: 40, ms: 0.4, script: null, replayed: false },
    ],
  });
  render(<StepProfiler />);
  expect(screen.queryByText(NOTHING)).toBeNull();
  expect(screen.getByText(/Step 0 is the game as it opened/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /^Go to step/ })).toHaveLength(2);
});
