import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CrewEditor } from "./CrewEditor";

const mocks = vi.hoisted(() => ({
  status: "loading",
  shown: true,
  popup: false,
  overlay: false,
  open: vi.fn(async () => {}),
  focus: vi.fn(async () => {}),
  layout: vi.fn(async () => {}),
  detach: vi.fn(),
  theme: vi.fn(async () => {}),
}));
vi.mock("./store", () => ({
  crewSurface: {
    state: (select: (state: { status: { state: string } }) => unknown) => select({ status: { state: mocks.status } }),
    attach: () => mocks.detach,
    open: mocks.open,
    focus: mocks.focus,
    layout: mocks.layout,
    theme: mocks.theme,
  },
}));
vi.mock("@/workbench/contributions", () => ({ useEditorShown: () => mocks.shown }));
vi.mock("@/platform/context", () => ({
  useContextKeys: (select: (state: { popupOpen: boolean; overlayOpen?: boolean }) => unknown) =>
    select({ popupOpen: mocks.popup, overlayOpen: mocks.overlay }),
}));
vi.mock("@/platform/themeWatch", () => ({ subscribeTheme: () => () => {} }));
beforeEach(() => {
  mocks.status = "loading";
  mocks.shown = true;
  mocks.popup = false;
  mocks.overlay = false;
  mocks.open.mockClear();
  mocks.focus.mockClear();
  mocks.layout.mockClear();
  mocks.detach.mockClear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["ready", "access-required"])("hands keyboard focus to the visible %s Crew surface", (status) => {
  mocks.status = status;
  render(<CrewEditor />);
  const surface = screen.getByRole("region", { name: "Crew" });
  expect(surface).toHaveAttribute("data-editor-focus");
  expect(surface).toHaveAttribute("tabindex", "-1");
  act(() => surface.focus());
  expect(surface).toHaveFocus();
  expect(mocks.focus).toHaveBeenCalledTimes(1);
});

it("hands off retained loading focus when Crew becomes ready, without stealing popup focus", () => {
  const view = render(<CrewEditor />);
  const surface = screen.getByRole("region", { name: "Crew" });
  act(() => surface.focus());
  mocks.focus.mockClear();
  mocks.popup = true;
  mocks.status = "ready";
  view.rerender(<CrewEditor />);
  expect(mocks.focus).not.toHaveBeenCalled();
  mocks.popup = false;
  mocks.shown = false;
  view.rerender(<CrewEditor />);
  expect(mocks.focus).not.toHaveBeenCalled();
  mocks.shown = true;
  view.rerender(<CrewEditor />);
  expect(mocks.focus).toHaveBeenCalledTimes(1);
  expect(mocks.open).toHaveBeenCalledTimes(1);
});

it("hides the native Crew child webview while notification balloons (overlayOpen) are visible", () => {
  mocks.status = "ready";
  const view = render(<CrewEditor />);
  mocks.layout.mockClear();
  mocks.overlay = true;
  view.rerender(<CrewEditor />);
  expect(mocks.layout).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ visible: false }));
});
