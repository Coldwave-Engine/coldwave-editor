import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Tabs } from "./Tabs";
import { TooltipHost, TOOLTIP_DELAY } from "./Tooltip";
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it("previews inactive tabs without selection and preserves automatic arrow-key activation", () => {
  vi.useFakeTimers();
  const select = vi.fn();
  render(
    <>
      <TooltipHost />
      <Tabs
        items={[
          { id: "one", label: "One", tooltip: "Cached one" },
          { id: "two", label: "Two", tooltip: "Cached two" },
        ]}
        activeId="one"
        onSelect={select}
      />
    </>,
  );
  const tabs = screen.getAllByRole("tab");
  fireEvent.pointerOver(tabs[1]!);
  act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
  expect(screen.getByRole("tooltip")).toHaveTextContent("Cached two");
  expect(select).not.toHaveBeenCalled();
  fireEvent.pointerOut(tabs[1]!);
  fireEvent.focusIn(tabs[1]!);
  act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
  expect(tabs[1]).toHaveAttribute("aria-describedby", screen.getByRole("tooltip").id);
  expect(select).not.toHaveBeenCalled();
  fireEvent.keyDown(tabs[0]!, { key: "ArrowRight" });
  expect(select).toHaveBeenCalledExactlyOnceWith("two");
});
