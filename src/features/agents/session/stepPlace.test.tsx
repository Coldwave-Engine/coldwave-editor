// @vitest-environment jsdom
/** Where a step is, at the end of its line, in a layout that words the conversation. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentEntry } from "@/bindings";
import { setChromeFilter } from "@/workbench/chromeFilter";
import { provideEditorService, type EditorService } from "@/workbench/contributions";
import { StepPlace } from "./StepPlace";

const step = (locations: string[], diffs: { path: string; added: number; removed: number }[] = []) =>
  ({
    type: "tool",
    id: "s",
    title: "Giving crate_a a body to push",
    kind: "edit",
    status: "running",
    locations,
    output: null,
    diffs,
  }) as Extract<AgentEntry, { type: "tool" }>;

afterEach(cleanup);

it("names the file a step works in and opens it", () => {
  const openFile = vi.fn(async () => {});
  provideEditorService({ openFile } as unknown as EditorService);
  const off = setChromeFilter({ conversation: { newTitle: "", prompt: "", scope: false } });
  render(<StepPlace entry={step(["/games/ballast/room1.toml"])} />);
  const place = screen.getByRole("button", { name: "room1.toml" });
  expect(place.getAttribute("title")).toBe("/games/ballast/room1.toml");
  fireEvent.click(place);
  expect(openFile).toHaveBeenCalledWith("/games/ballast/room1.toml", { focus: true });
  cleanup();
  // A step whose changes are counted, or with no place, says nothing more.
  render(<StepPlace entry={step(["/games/ballast/room1.toml"], [{ path: "room1.toml", added: 2, removed: 1 }])} />);
  render(<StepPlace entry={step([])} />);
  expect(screen.queryByRole("button")).toBeNull();
  off();
});

it("is not drawn where the layout does not word the conversation", () => {
  render(<StepPlace entry={step(["/games/ballast/room1.toml"])} />);
  expect(screen.queryByRole("button")).toBeNull();
});
