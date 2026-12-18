import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerToolWindow } from "../contributions";
import { resetToolWindowLayout, showToolWindow } from "./store";
import { ToolWindowLayout } from "./ToolWindows";

// Activation of a tool window whose view already holds the focus. Upstream moves the focus to the
// view's content on every activation; the tree main began from keeps a field the view focused
// itself (header.test.tsx holds that for a view that names no preferred field). The two meet here:
// a view that names its preferred field gets it, as upstream's Commit window does when its
// shortcut is pressed from the Changes tree (e2e/commit.spec.ts, "gives its message preferred focus").

let disposers: Array<() => void> = [];

beforeEach(() => {
  resetToolWindowLayout();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  for (const dispose of disposers) dispose();
  disposers = [];
});

function show(component: () => React.JSX.Element) {
  disposers.push(
    registerToolWindow({
      id: "draft",
      title: "Draft",
      icon: "file",
      anchor: "left",
      requiresProject: false,
      component,
    }),
  );
  showToolWindow("draft", true);
  render(<ToolWindowLayout editor={null} />);
}

it("moves the focus from elsewhere in the view to the field the view names as preferred", async () => {
  show(() => (
    <>
      <div role="tree" aria-label="Changes" tabIndex={0} />
      <textarea aria-label="Message" data-autofocus />
    </>
  ));
  screen.getByRole("tree", { name: "Changes" }).focus();
  await act(async () => vi.advanceTimersByTime(32));
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
});

it("does so again on a later activation, with the view already mounted", async () => {
  show(() => (
    <>
      <div role="tree" aria-label="Changes" tabIndex={0} />
      <textarea aria-label="Message" data-autofocus />
    </>
  ));
  await act(async () => vi.advanceTimersByTime(32));
  screen.getByRole("tree", { name: "Changes" }).focus();
  act(() => showToolWindow("draft", true));
  await act(async () => vi.advanceTimersByTime(32));
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
});

it("leaves the focus where the view put it when the view names no preferred field", async () => {
  show(() => (
    <>
      <input aria-label="Filter" />
      <div role="tree" aria-label="Changes" tabIndex={0} />
    </>
  ));
  screen.getByRole("tree", { name: "Changes" }).focus();
  await act(async () => vi.advanceTimersByTime(32));
  expect(screen.getByRole("tree", { name: "Changes" })).toHaveFocus();
});
