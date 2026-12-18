import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  open: vi.fn(),
  rows: [] as import("./displayFileRoutes").DisplayFileRow[],
  refresh: vi.fn(),
}));
vi.mock("@/platform/i18n", () => ({ tx: (s: string) => s }));
vi.mock("@/ui", () => ({
  Button: ({
    size: _size,
    variant: _variant,
    ...props
  }: import("react").ButtonHTMLAttributes<HTMLButtonElement> & { size?: string; variant?: string }) => (
    <button {...props} />
  ),
}));
vi.mock("./displayFileActions", () => ({
  currentDisplayFiles: () => {
    m.refresh();
    return m.rows;
  },
}));
vi.mock("./usePreviewAction", () => ({ usePreviewAction: () => ({ open: m.open, busy: false, error: null }) }));
vi.mock("@/workbench/contributions", () => ({
  editorService: () => ({ onActiveInputChange: () => () => {} }),
  useContributions: { subscribe: () => () => {} },
}));
import { DisplayFiles } from "./DisplayFiles";
beforeEach(() => {
  vi.clearAllMocks();
  m.rows = [];
  m.open.mockResolvedValue(undefined);
});
it("shows an actionable empty state and refresh goes through an existing action", async () => {
  render(<DisplayFiles />);
  expect(screen.getByRole("status")).toHaveTextContent("Open a previewable file");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(m.open).toHaveBeenCalledWith("preview.refreshFiles"));
});
it("offers viewer and Browser routes while keeping unsupported PDF/video honest", () => {
  m.rows = [
    { key: "a", title: "Image", path: "/p/a.png", status: "ready" },
    { key: "b", title: "HTML", path: "/p/a.html", status: "browser" },
    { key: "c", title: "PDF", path: "/p/a.pdf", status: "pdf-unavailable" },
    { key: "d", title: "Video", path: "/p/a.mp4", status: "video-unavailable" },
  ];
  render(<DisplayFiles />);
  fireEvent.click(screen.getByRole("button", { name: "Open preview" }));
  expect(m.open).toHaveBeenCalledWith("preview.openViewer", "a");
  fireEvent.click(screen.getByRole("button", { name: "Open in Browser" }));
  expect(m.open).toHaveBeenCalledWith("browser.previewFile", "/p/a.html");
  expect(screen.getByText("PDF preview is not available in this build.")).toBeVisible();
  expect(screen.getByText("Video preview is not available in this build.")).toBeVisible();
});
