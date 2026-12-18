import { useDocMeta, type DocMeta } from "../model/document";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { notifyTabTitlesChanged, registerEditorKind } from "@/workbench/contributions";
import type { TooltipDetails } from "@/ui/Tooltip";
import { useTabs } from "../controller";
import type { Tab } from "../model/tabs";
import { EditorAreaView } from "./EditorArea";

vi.mock("../controller", async (original) => ({
  ...(await original<object>()),
  editorController: () => ({ publishContext: vi.fn(), tabMenu: () => [] }),
}));
vi.mock("./TextEditorHost", () => ({ TextEditorHost: () => null }));
vi.mock("./FindBar", () => ({ FindBar: () => null }));
vi.mock("./Banner", () => ({ EditorBanners: () => null, VirtualBanner: () => null }));
vi.mock("./StatusItems", () => ({ CodeBreadcrumbs: () => null }));

/** The title a kind reports; changed behind the tab strip's back, like a renamed task. */
let title = "Alpha";
let iconImage: string | undefined;
let tooltip: TooltipDetails | undefined;
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const disposer = registerEditorKind({
  kind: "renamable",
  component: () => null,
  title: () => title,
  icon: () => "toolwindow-agents",
  iconImage: () => iconImage,
  tooltip: () => tooltip,
  document: {
    isDirty: () => true,
    flush: async () => {},
    save: async () => {},
    prepareClose: async () => {},
    cancelClose: () => {},
    discard: async () => {},
    close: async () => {},
  },
});

const tab: Tab = { id: "t1", input: { kind: "renamable", key: "k" }, preview: false, pinned: false };
const original = useTabs.getState();

function show() {
  act(() =>
    useTabs.setState({
      layout: { kind: "pane", paneId: "p1" },
      panes: { p1: { id: "p1", tabs: [tab], active: tab.id, mru: [tab.id] } },
      activePane: "p1",
      closed: [],
    }),
  );
}

const label = () => screen.getByRole("tab").textContent ?? "";

afterEach(() => {
  cleanup();
  useTabs.setState(original, true);
  title = "Alpha";
  iconImage = undefined;
  tooltip = undefined;
});
afterAll(() => disposer());

describe("editor tab titles", () => {
  it("refreshes a safe photo without replacing the tab, and falls back on decode failure or access loss", () => {
    show();
    render(<EditorAreaView />);
    const tab = screen.getByRole("tab");
    const button = tab;
    const fallback = tab.querySelector("svg");
    expect(fallback).not.toBeNull();
    iconImage = PNG;
    act(() => notifyTabTitlesChanged());
    expect(screen.getByRole("tab")).toBe(button);
    expect(tab.querySelector("img")?.getAttribute("src")).toBe(PNG);
    expect(tab.querySelector("img")?.getAttribute("alt")).toBe("");
    fireEvent.error(tab.querySelector("img")!);
    expect(tab.querySelector("img")).toBeNull();
    expect(tab.querySelector("svg")).not.toBeNull();
    iconImage = undefined;
    act(() => notifyTabTitlesChanged());
    expect(tab.querySelector("img")).toBeNull();
  });

  it("never loads remote or active image URLs supplied by an editor kind", () => {
    show();
    iconImage = "https://untrusted.example/tracking.png";
    render(<EditorAreaView />);
    expect(screen.getByRole("tab").querySelector("img")).toBeNull();
    iconImage = "data:image/svg+xml,<svg/>";
    act(() => notifyTabTitlesChanged());
    expect(screen.getByRole("tab").querySelector("img")).toBeNull();
  });

  it("recomputes a kind's title when the tab-title revision is bumped", () => {
    show();
    render(<EditorAreaView />);
    expect(label()).toContain("Alpha");

    // The task was renamed: the kind reports the new title, and the store says so.
    title = "Beta";
    act(() => notifyTabTitlesChanged());

    expect(label()).toContain("Beta");
  });

  it("leaves unrelated tab state alone", () => {
    show();
    render(<EditorAreaView />);
    const modified = screen.getAllByLabelText("Modified");
    const state = useTabs.getState();
    title = "Beta";
    act(() => notifyTabTitlesChanged());
    expect(useTabs.getState()).toBe(state);
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(label()).not.toContain("Alpha");
    expect(screen.getAllByLabelText("Modified")).toEqual(modified);
  });

  it("refreshes the same input in every split pane", () => {
    show();
    act(() =>
      useTabs.setState({
        layout: {
          kind: "split",
          id: "split",
          dir: "row",
          children: [
            { kind: "pane", paneId: "p1" },
            { kind: "pane", paneId: "p2" },
          ],
        },
        panes: {
          ...useTabs.getState().panes,
          p2: { id: "p2", tabs: [tab], active: tab.id, mru: [tab.id] },
        },
      }),
    );
    render(<EditorAreaView />);
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    title = "Beta";
    act(() => notifyTabTitlesChanged());
    expect(screen.getAllByRole("tab").every((el) => el.textContent?.includes("Beta"))).toBe(true);
  });
});

it("keeps the compact tab title while updating cached rich hover details", () => {
  show();
  tooltip = { title: "Alpha", badge: "Virtual member", description: "Product Ads · Reviewer", image: PNG };
  render(<EditorAreaView />);
  const tab = screen.getByRole("tab");
  expect(tab.textContent).toContain("Alpha");
  expect(tab.textContent).not.toContain("Virtual member");
  expect(tab).toHaveAttribute("data-tooltip", "Alpha");
  expect(tab).toHaveAttribute("data-tooltip-description", "Product Ads · Reviewer");
  expect(tab).toHaveAttribute("data-tooltip-image", PNG);
  tooltip = { title: "Alpha", badge: "Virtual member" };
  act(() => notifyTabTitlesChanged());
  expect(screen.getByRole("tab")).toBe(tab);
  expect(tab).not.toHaveAttribute("data-tooltip-description");
  expect(tab).not.toHaveAttribute("data-tooltip-image");
});

it("refreshes loaded file metadata while the file tab remains inactive", () => {
  const previous = useDocMeta.getState();
  const input = { kind: "file", key: "/project/index.ts", path: "/project/index.ts" };
  const meta = { path: input.path, language: "typescript", encoding: "UTF-8", dirty: false, readOnly: true } as DocMeta;
  try {
    act(() => {
      useDocMeta.setState({ [input.path]: meta });
      useTabs.setState({
        layout: { kind: "pane", paneId: "p1" },
        activePane: "p1",
        closed: [],
        panes: {
          p1: {
            id: "p1",
            tabs: [tab, { id: "file", input, preview: false, pinned: false }],
            active: tab.id,
            mru: [tab.id],
          },
        },
      });
    });
    render(<EditorAreaView />);
    const file = screen.getByRole("tab", { name: /index.ts/ });
    expect(file).toHaveAttribute("aria-selected", "false");
    expect(file).toHaveAttribute("data-tooltip-description", expect.stringContaining("typescript\nUTF-8"));
    expect(file).toHaveAttribute("data-tooltip-badge", "Read-only");
    act(() => useDocMeta.setState({ [input.path]: { ...meta, encoding: "UTF-16", dirty: true } }));
    expect(file).toHaveAttribute("data-tooltip-description", expect.stringContaining("UTF-16"));
    expect(file).toHaveAttribute("data-tooltip-badge", "Modified · Read-only");
    fireEvent.pointerOver(file);
    expect(useTabs.getState().panes.p1!.active).toBe(tab.id);
  } finally {
    useDocMeta.setState(previous, true);
  }
});
