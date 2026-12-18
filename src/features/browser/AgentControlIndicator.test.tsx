import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AgentControlIndicator } from "./AgentControlIndicator";

describe("Browser control presence", () => {
  it("offers explicit agent consent while the human owns the target", () => {
    const resume = vi.fn(),
      takeover = vi.fn();
    render(<AgentControlIndicator agent={false} loading={false} onResume={resume} onTakeControl={takeover} />);
    expect(screen.getByRole("status")).toHaveTextContent("You have control");
    fireEvent.click(screen.getByRole("button", { name: "Allow agent control" }));
    expect(resume).toHaveBeenCalledOnce();
    expect(takeover).not.toHaveBeenCalled();
  });
  it("keeps Take control available while actual navigation is loading", () => {
    const takeover = vi.fn();
    const { rerender } = render(<AgentControlIndicator agent loading onResume={vi.fn()} onTakeControl={takeover} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading page…");
    const button = screen.getByRole("button", { name: "Take control" });
    button.focus();
    fireEvent.click(button);
    expect(takeover).toHaveBeenCalledOnce();
    rerender(<AgentControlIndicator agent={false} loading={false} onResume={vi.fn()} onTakeControl={takeover} />);
    expect(screen.getByRole("status")).toHaveTextContent("You have control");
    expect(screen.queryByText("Loading page…")).toBeNull();
    expect(screen.getByRole("button", { name: "Allow agent control" })).toHaveFocus();
  });
  it("does not invent action activity for an idle agent session", () => {
    render(<AgentControlIndicator agent loading={false} onResume={vi.fn()} onTakeControl={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Agent control enabled");
    expect(screen.queryByText("Loading page…")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
