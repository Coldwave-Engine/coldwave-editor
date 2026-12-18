import { act, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { passingNote } from "./passingNote";
import { HAPPENED_MS, useSaying } from "./saying";

afterEach(() => vi.useRealTimers());

describe("a thing done, said in the dock and let pass", () => {
  it("says the title, keeps the rest as its title, offers its one way on, and is gone after the dock's seconds", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    passingNote({
      title: "Renamed main.luau to rules.luau",
      body: "3 names written over.",
      action: { label: "Take the rename back", run },
    });
    const saying = renderHook(() => useSaying());
    const line = render(<>{saying.result.current?.what}</>);
    expect(line.container.textContent).toBe("Renamed main.luau to rules.luau · Take the rename back");
    expect(line.container.querySelector("[title]")?.getAttribute("title")).toBe("3 names written over.");
    line.getByRole("button", { name: "Take the rename back" }).click();
    expect(run).toHaveBeenCalledOnce();
    act(() => void vi.advanceTimersByTime(HAPPENED_MS));
    expect(saying.result.current).toBeNull();
  });
});
