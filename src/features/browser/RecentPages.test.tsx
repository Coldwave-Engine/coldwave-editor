import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ButtonHTMLAttributes, InputHTMLAttributes } from "react";
import type { BrowserHistoryEntry } from "./types";
import { ToolWindowShownProvider } from "@/workbench/contributions";

const mocks = vi.hoisted(() => ({
  project: { root: "/one" } as { root: string } | null,
  setProject: vi.fn<(project: { root: string } | null) => void>(),
  setRemote: vi.fn<(session: { host: string } | null) => void>(),
  execute: vi.fn(),
  confirm: vi.fn(),
  pages: [] as BrowserHistoryEntry[],
  api: { available: vi.fn(), capabilities: vi.fn(), history: vi.fn(), deleteHistory: vi.fn(), clearHistory: vi.fn() },
}));
vi.mock("@/platform/project", async () => {
  const { create } = await import("zustand");
  const useProject = create(() => ({ project: mocks.project }));
  mocks.setProject.mockImplementation((project) => {
    mocks.project = project;
    useProject.setState({ project });
  });
  return { useProject };
});
vi.mock("@/platform/remote", async () => {
  const { create } = await import("zustand");
  const useRemote = create(() => ({ session: null as { host: string } | null }));
  mocks.setRemote.mockImplementation((session) => useRemote.setState({ session }));
  return { useRemote };
});
vi.mock("@/platform/actions", () => ({ executeAction: mocks.execute, executeActionOrThrow: mocks.execute }));
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));
vi.mock("@/workbench/messages", () => ({ confirm: mocks.confirm }));
vi.mock("./backend", () => ({ browserBackend: mocks.api }));
vi.mock("@/ui", () => ({
  Button: ({
    size: _size,
    variant: _variant,
    icon: _icon,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & { size?: string; variant?: string; icon?: string }) => (
    <button type="button" {...props} />
  ),
  IconButton: ({
    icon: _icon,
    title,
    action: _action,
    actionArg: _arg,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: string; action?: string; actionArg?: unknown }) => (
    <button type="button" aria-label={title} {...props} />
  ),
  Input: (props: InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  Icon: () => null,
}));
import { RecentPages } from "./RecentPages";
import { BrowserWorkspace } from "./BrowserWorkspace";
import { SessionPanel } from "./SessionPanel";
import {
  clearBrowserHistory,
  deleteBrowserHistory,
  loadBrowserSessions,
  invalidateBrowserHistory,
  resetBrowserSessions,
  searchBrowserHistory,
  useBrowserSessions,
} from "./sessions";

const page = (id: number, title = "Page " + id): BrowserHistoryEntry => ({
  id: String(id),
  title,
  url: "http://localhost:5173/page-" + id,
  visitedAt: 1700000000000 + id,
  visitCount: 1,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.setProject({ root: "/one" });
  mocks.setRemote(null);
  resetBrowserSessions();
  mocks.pages = Array.from({ length: 8 }, (_, i) => page(i));
  mocks.api.available.mockReturnValue(true);
  mocks.api.capabilities.mockResolvedValue({ available: true, persistentProfiles: true });
  mocks.api.history.mockImplementation(async (query: string) =>
    mocks.pages.filter((p) => (p.title + " " + p.url).toLowerCase().includes(query.toLowerCase())),
  );
  mocks.api.deleteHistory.mockImplementation(async (id: string) => {
    mocks.pages = mocks.pages.filter((p) => p.id !== id);
  });
  mocks.api.clearHistory.mockImplementation(async () => {
    mocks.pages = [];
  });
  mocks.confirm.mockResolvedValue(true);
  mocks.execute.mockImplementation(async (id: string, arg?: { query?: string; entryId?: string }) => {
    if (id === "browser.refreshHistory") return searchBrowserHistory();
    if (id === "browser.searchHistory") return searchBrowserHistory(arg?.query ?? "");
    if (id === "browser.deleteHistory") return deleteBrowserHistory(arg!.entryId!);
    if (id === "browser.clearHistory") return clearBrowserHistory();
    if (id === "browser.loadSessions") return loadBrowserSessions();
  });
});

describe("Browser start-page recents", () => {
  it("refreshes visible recents after a remembered ready generation while preserving the applied query", async () => {
    render(<RecentPages mode="workspace" />);
    await screen.findByText("Page 7");
    const input = screen.getByRole("textbox", { name: "Search browsing history" });
    fireEvent.change(input, { target: { value: "page-0" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("Page 0");
    mocks.pages = [page(9, "New page-0 match"), page(0)];
    act(() => invalidateBrowserHistory());
    await screen.findByText("New page-0 match");
    expect(input).toHaveValue("page-0");
    expect(mocks.api.history).toHaveBeenLastCalledWith("page-0", 100);
    expect(mocks.api.history).toHaveBeenCalledTimes(3);
  });
  it("does not fetch remembered history for a Private start when another page invalidates history", () => {
    render(<RecentPages mode="private" />);
    act(() => invalidateBrowserHistory());
    expect(mocks.api.history).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("defers SessionPanel refresh while its editor is hidden", async () => {
    const panel = (active: boolean) => <SessionPanel browserKey="browser:fixture" mode="workspace" active={active} />;
    const view = render(panel(true));
    await screen.findByText("Page 7");
    view.rerender(panel(false));
    mocks.pages = [page(10, "Visited from another tab")];
    act(() => invalidateBrowserHistory());
    expect(mocks.api.history).toHaveBeenCalledTimes(1);
    view.rerender(panel(true));
    await screen.findByText("Visited from another tab");
    expect(mocks.api.history).toHaveBeenCalledTimes(2);
  });
  it("keeps the side-panel search aligned with an applied recents query", async () => {
    render(
      <>
        <RecentPages mode="workspace" />
        <SessionPanel browserKey="browser:fixture" mode="workspace" />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText("Page 7")).toHaveLength(2));
    const inputs = screen.getAllByRole("textbox", { name: "Search browsing history" });
    fireEvent.change(inputs[1]!, { target: { value: "page-0" } });
    fireEvent.submit(inputs[1]!.closest("form")!);
    await waitFor(() => expect(screen.getAllByText("Page 0")).toHaveLength(2));
    expect(inputs[0]).toHaveValue("page-0");
    expect(inputs[1]).toHaveValue("page-0");
    fireEvent.change(inputs[0]!, { target: { value: "page-1" } });
    fireEvent.submit(inputs[0]!.closest("form")!);
    await waitFor(() => expect(screen.getAllByText("Page 1")).toHaveLength(2));
    expect(inputs[1]).toHaveValue("page-1");
  });

  it("synchronizes applied searches across visible surfaces while preserving unsubmitted typing", async () => {
    const view = render(
      <>
        <RecentPages mode="workspace" />
        <RecentPages mode="workspace" />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText("Page 7")).toHaveLength(2));
    const inputs = screen.getAllByRole("textbox", { name: "Search browsing history" });
    fireEvent.change(inputs[1]!, { target: { value: "unfinished" } });
    fireEvent.change(inputs[0]!, { target: { value: "page-0" } });
    fireEvent.submit(inputs[0]!.closest("form")!);
    await waitFor(() => expect(screen.getAllByText("Page 0")).toHaveLength(2));
    expect(inputs[0]).toHaveValue("page-0");
    expect(inputs[1]).toHaveValue("page-0");
    fireEvent.change(inputs[0]!, { target: { value: "unsent draft" } });
    expect(inputs[0]).toHaveValue("unsent draft");
    expect(inputs[1]).toHaveValue("page-0");
    view.rerender(
      <>
        <RecentPages mode="workspace" />
        <RecentPages mode="workspace" />
        <RecentPages mode="workspace" />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText("Page 7")).toHaveLength(3));
    for (const input of screen.getAllByRole("textbox", { name: "Search browsing history" }))
      expect(input).toHaveValue("");
  });

  it("shows the newest six with useful titles/URLs and exact reopen/remove actions", async () => {
    render(<RecentPages mode="workspace" />);
    await screen.findByText("Page 7");
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(6);
    expect(rows.map((row) => row.querySelector("strong")?.textContent)).toEqual([
      "Page 7",
      "Page 6",
      "Page 5",
      "Page 4",
      "Page 3",
      "Page 2",
    ]);
    expect(within(rows[0]!).getByText("http://localhost:5173/page-7")).toBeVisible();
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Page 7/ }));
    expect(mocks.execute).toHaveBeenCalledWith("browser.reopenHistory", { entryId: "7" });
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Delete history entry" }));
    await waitFor(() => expect(screen.queryByText("Page 7")).not.toBeInTheDocument());
    expect(mocks.api.deleteHistory).toHaveBeenCalledExactlyOnceWith("7");
    fireEvent.click(screen.getByRole("button", { name: "View all history" }));
    expect(mocks.execute).toHaveBeenCalledWith("browser.open", { showHistory: true });
  });
  it("shows an honest empty state and distinguishes an empty search", async () => {
    mocks.pages = [];
    render(<RecentPages mode="workspace" />);
    await screen.findByText("No remembered pages yet.");
    expect(screen.getByRole("button", { name: "Clear history" })).toBeEnabled();
    const input = screen.getByRole("textbox", { name: "Search browsing history" });
    fireEvent.change(input, { target: { value: "missing" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("No matching pages.");
  });
  it("searches beyond the visible six and preserves the bounded newest-first result order", async () => {
    render(<RecentPages mode="workspace" />);
    await screen.findByText("Page 7");
    expect(screen.queryByText("Page 0")).not.toBeInTheDocument();
    const input = screen.getByRole("textbox", { name: "Search browsing history" });
    fireEvent.change(input, { target: { value: "page-0" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("Page 0");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(mocks.api.history).toHaveBeenLastCalledWith("page-0", 100);
  });
  it("clears only after the existing all-time confirmation is accepted", async () => {
    render(<RecentPages mode="workspace" />);
    await screen.findByText("Page 7");
    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    await waitFor(() => expect(useBrowserSessions.getState().changing).toBe(false));
    expect(mocks.api.clearHistory).not.toHaveBeenCalled();
    expect(screen.getByText("Page 7")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    await screen.findByText("No remembered pages yet.");
    expect(mocks.api.clearHistory).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.confirm.mock.calls[1]![0].message).toContain("Cookies and site storage stay unchanged");
  });
  it("never discloses cached remembered pages or fetches history on an explicitly Private start", () => {
    useBrowserSessions.setState({ history: [page(99, "Cached remembered page")] });
    render(<RecentPages mode="private" />);
    expect(screen.queryByText("Cached remembered page")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Recent pages" })).not.toBeInTheDocument();
    expect(mocks.api.history).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("does not refresh recents while the editor is hidden or its side panel is open", () => {
    render(<RecentPages mode="workspace" active={false} />);
    expect(mocks.api.history).not.toHaveBeenCalled();
  });
  it.each(["/two", "/one"])("drops late results when the project is replaced at %s", async (root) => {
    let resolve!: (pages: BrowserHistoryEntry[]) => void;
    mocks.api.history.mockImplementationOnce(
      () =>
        new Promise<BrowserHistoryEntry[]>((done) => {
          resolve = done;
        }),
    );
    render(<RecentPages mode="workspace" />);
    await waitFor(() => expect(mocks.api.history).toHaveBeenCalledTimes(1));
    mocks.pages = [page(10, "New workspace page")];
    act(() => {
      mocks.setProject({ root });
      resetBrowserSessions();
    });
    await screen.findByText("New workspace page");
    await act(async () => {
      resolve([page(20, "Old workspace page")]);
    });
    expect(screen.queryByText("Old workspace page")).not.toBeInTheDocument();
    expect(screen.getByText("New workspace page")).toBeVisible();
  });
});

describe("Browser native workspace landing", () => {
  it("refreshes after a remembered page is visited while the sidebar is hidden", async () => {
    mocks.pages = [];
    const sidebar = (shown: boolean) => (
      <ToolWindowShownProvider value={shown}>
        <BrowserWorkspace />
      </ToolWindowShownProvider>
    );
    const view = render(sidebar(true));
    await screen.findByText("No remembered pages yet.");
    expect(mocks.api.history).toHaveBeenCalledTimes(1);
    view.rerender(sidebar(false));
    mocks.pages = [page(9, "Visited while hidden")];
    act(() => {
      invalidateBrowserHistory();
      useBrowserSessions.setState({ notice: "Unrelated store update" });
    });
    view.rerender(sidebar(false));
    expect(mocks.api.history).toHaveBeenCalledTimes(1);
    view.rerender(sidebar(true));
    await screen.findByText("Visited while hidden");
    expect(mocks.api.history).toHaveBeenCalledTimes(2);
    expect(mocks.api.capabilities).toHaveBeenCalledTimes(1);
  });
  it("does not load capabilities or history for an initially hidden sidebar", async () => {
    const sidebar = (shown: boolean) => (
      <ToolWindowShownProvider value={shown}>
        <BrowserWorkspace />
      </ToolWindowShownProvider>
    );
    const view = render(sidebar(false));
    expect(mocks.api.capabilities).not.toHaveBeenCalled();
    expect(mocks.api.history).not.toHaveBeenCalled();
    view.rerender(sidebar(true));
    await screen.findByText("Page 7");
    expect(mocks.api.capabilities).toHaveBeenCalledTimes(1);
    expect(mocks.api.history).toHaveBeenCalledTimes(1);
  });
  it("loads remembered recents but never opens or navigates a page without a click", async () => {
    render(<BrowserWorkspace />);
    await screen.findByText("Page 7");
    expect(mocks.execute.mock.calls.some(([id]) => id === "browser.open" || id === "browser.navigate")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open Browser" }));
    expect(mocks.execute).toHaveBeenCalledWith("browser.open", undefined);
    await waitFor(() => expect(screen.getByRole("button", { name: "New private" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "New private" }));
    expect(mocks.execute).toHaveBeenCalledWith("browser.open", { mode: "private" });
  });
  it("does not make Browser IPC requests in a remote workspace", () => {
    mocks.setRemote({ host: "synthetic-remote" });
    render(<BrowserWorkspace />);
    expect(screen.getByRole("button", { name: "Open Browser" })).toBeDisabled();
    expect(mocks.api.capabilities).not.toHaveBeenCalled();
    expect(mocks.api.history).not.toHaveBeenCalled();
  });
  it("does not make Browser IPC requests without a project", () => {
    mocks.setProject(null);
    render(<BrowserWorkspace />);
    expect(screen.getByRole("button", { name: "Open Browser" })).toBeDisabled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
