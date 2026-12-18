// @vitest-environment jsdom
/** The card over a game whose engine is missing: plain words, and the two ways on. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const executeAction = vi.fn();
vi.mock("@/platform/actions", () => ({ executeAction: (...args: unknown[]) => executeAction(...args) }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { StopCard } from "./StopCard";

afterEach(() => {
  cleanup();
  executeAction.mockReset();
});

it("with no engine, it says where it looked and offers to try again or choose one", () => {
  const message = "The engine was not found: none is set in Settings, none came with this app, and none is on PATH";
  render(<StopCard stop={{ when: "tool", file: null, name: null, line: null, code: null, message }} over={false} />);
  expect(screen.getByRole("heading", { name: "The engine is not ready" })).toBeTruthy();
  expect(screen.getByText(message)).toBeTruthy();
  // The tool's own name is never what a person reads here.
  expect(screen.getByRole("alert").textContent).not.toMatch(/\bven\b/i);
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Try again",
    "Choose the engine…",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Choose the engine…" }));
  expect(executeAction).toHaveBeenLastCalledWith("studio.engine.choose");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(executeAction).toHaveBeenLastCalledWith("studio.game.detect");
});
