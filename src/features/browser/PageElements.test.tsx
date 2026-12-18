import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BrowserSnapshot } from "./types";
import { PageElements } from "./PageElements";

const nodes = Array.from({ length: 200 }, (_, i) => ({
  elementRef: "ref-" + i,
  tag: "button",
  role: "button",
  name: "Node " + i,
  text: "",
})) as BrowserSnapshot["nodes"];
function Harness() {
  const [selected, select] = useState<string | null>(null);
  return (
    <>
      <button>Before</button>
      <PageElements nodes={nodes} selectedRef={selected} onSelect={select} />
      <button>After</button>
    </>
  );
}
describe("Browser page-element keyboard navigation", () => {
  it("keeps one Tab stop and uses arrows, Home and End across 200 elements", () => {
    render(<Harness />);
    const options = screen.getAllByRole("option");
    expect(options.filter((n) => n.tabIndex === 0)).toEqual([options[0]]);
    fireEvent.focus(options[0]!);
    fireEvent.keyDown(options[0]!, { key: "ArrowDown" });
    expect(options[1]).toHaveFocus();
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options.filter((n) => n.tabIndex === 0)).toEqual([options[1]]);
    fireEvent.keyDown(options[1]!, { key: "End" });
    expect(options[199]).toHaveFocus();
    fireEvent.keyDown(options[199]!, { key: "ArrowDown" });
    expect(options[199]).toHaveFocus();
    fireEvent.keyDown(options[199]!, { key: "Home" });
    expect(options[0]).toHaveFocus();
    fireEvent.keyDown(options[0]!, { key: "ArrowUp" });
    expect(options[0]).toHaveFocus();
  });
  it("does not trap Tab or modified keys and retains pointer selection", () => {
    render(<Harness />);
    const options = screen.getAllByRole("option");
    act(() => options[0]!.focus());
    expect(fireEvent.keyDown(options[0]!, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(options[0]!, { key: "End", ctrlKey: true })).toBe(true);
    expect(options[0]).toHaveFocus();
    fireEvent.click(options[4]!);
    expect(options[4]).toHaveAttribute("aria-selected", "true");
    expect(options.filter((n) => n.tabIndex === 0)).toEqual([options[4]]);
  });
  it("recovers a tab stop after inspection replaces the selected element and handles empty snapshots", () => {
    const { rerender } = render(<PageElements nodes={nodes} selectedRef="ref-199" onSelect={vi.fn()} />);
    expect(screen.getAllByRole("option").filter((n) => n.tabIndex === 0)).toEqual([screen.getAllByRole("option")[199]]);
    rerender(<PageElements nodes={nodes.slice(0, 2)} selectedRef="ref-199" onSelect={vi.fn()} />);
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("tabindex", "0");
    rerender(<PageElements nodes={[]} selectedRef="ref-199" onSelect={vi.fn()} />);
    expect(screen.queryByRole("option")).toBeNull();
  });
});
