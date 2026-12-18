import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

const logErrorMock = vi.hoisted(() => vi.fn());
vi.mock("@/platform/errorLog", () => ({ logError: logErrorMock }));

function Flaky({ fail, label }: { fail: boolean; label: string }) {
  if (fail) throw new Error(`${label} exploded`);
  return <div>{label} ready</div>;
}

describe("ErrorBoundary", () => {
  afterEach(() => {
    logErrorMock.mockReset();
    vi.restoreAllMocks();
  });

  it("logs caught errors via logError and lets recoverable views reload", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldFail = true;
    const Controlled = () => <Flaky fail={shouldFail} label="Panel" />;

    render(
      <div>
        <ErrorBoundary name="tool window demo" recoverable>
          <Controlled />
        </ErrorBoundary>
        <div>Sibling intact</div>
      </div>,
    );

    expect(screen.getByText("This view could not be displayed")).toBeInTheDocument();
    expect(screen.getByText("Panel exploded")).toBeInTheDocument();
    expect(screen.getByText("Sibling intact")).toBeInTheDocument();
    expect(logErrorMock).toHaveBeenCalledWith("[workbench] tool window demo crashed", expect.any(Error));

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(screen.getByText("Panel ready")).toBeInTheDocument();
  });

  it("resets automatically when resetKey changes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary name="editor tab custom" resetKey="tab-1" recoverable>
        <Flaky fail label="Broken tab" />
      </ErrorBoundary>,
    );

    expect(screen.getByText("This view could not be displayed")).toBeInTheDocument();

    rerender(
      <ErrorBoundary name="editor tab custom" resetKey="tab-2" recoverable>
        <Flaky fail={false} label="Healthy tab" />
      </ErrorBoundary>,
    );

    expect(screen.getByText("Healthy tab ready")).toBeInTheDocument();
  });

  it("renders nothing by default when non-recoverable and supports custom fallbacks", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(
      <div>
        <ErrorBoundary name="banner">
          <Flaky fail label="Banner" />
        </ErrorBoundary>
        <ErrorBoundary name="custom" fallback={(err) => <span>Fallback: {err.message}</span>}>
          <Flaky fail label="Slot" />
        </ErrorBoundary>
      </div>,
    );

    expect(screen.getByText("Fallback: Slot exploded")).toBeInTheDocument();
    expect(container.textContent).toBe("Fallback: Slot exploded");
  });
});
