import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyComponent } from "./lazy";

const logErrorMock = vi.hoisted(() => vi.fn());
vi.mock("@/platform/errorLog", () => ({ logError: logErrorMock }));

describe("lazyComponent", () => {
  afterEach(() => {
    logErrorMock.mockReset();
    vi.restoreAllMocks();
  });

  it("surfaces chunk load failures with an inline Retry action that recovers", async () => {
    let attempts = 0;
    const View = lazyComponent(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("chunk fetch failed");
      return function LoadedView({ text }: { text: string }) {
        return <div>Loaded: {text}</div>;
      };
    });

    render(<View text="Crew" />);

    expect(await screen.findByText("This view could not be loaded")).toBeInTheDocument();
    expect(screen.getByText("chunk fetch failed")).toBeInTheDocument();
    expect(logErrorMock).toHaveBeenCalledWith("could not load view", expect.any(Error));

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Loaded: Crew")).toBeInTheDocument());
    expect(attempts).toBe(2);
  });
});
