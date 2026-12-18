// @vitest-environment jsdom
/** The dock's Problems: an error is marked with the red ✕, a warning with the kit's warning mark in amber. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { ProblemsPanel } from "./ProblemsPanel";
import { useStudio } from "./store";

afterEach(cleanup);

it("marks an error with the ✕ and a warning with the warning mark", () => {
  const problem = (code: string, error: boolean, message: string) => ({
    file: "/game/race.luau",
    line: 30,
    code,
    error,
    message,
    entity: null,
  });
  useStudio.setState({
    check: [
      problem("E0301", true, "E0301 race.luau line 31: the script is not valid Luau. Fix that line."),
      problem("W0309", false, "W0309 race.luau line 31: a value is set and never read."),
    ],
    scene: "demo.toml",
  });
  render(<ProblemsPanel />);
  const rows = screen.getAllByRole("listitem");
  expect(rows.map((row) => row.querySelector("svg")!.dataset.icon)).toEqual(["x", "warn"]);
  expect(rows[1]!.querySelector("svg")!.getAttribute("class")).toMatch(/problemWarning/);
});
