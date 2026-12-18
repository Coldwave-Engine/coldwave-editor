import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { waitFor } from "@testing-library/react";
import type { PluginInfo, UiContribution } from "@/bindings";
import { addFileIconProvider, addPathIconProvider, fileIconName, registerExternalIcons } from "@/ui";
import { useContributions, useEditorTabTitles, type EditorInput } from "@/workbench/contributions";
import { createMemoryPluginsBackend, setPluginsBackend } from "../backend";
import { pluginIconName } from "../pluginIcon";
import { clearUiContributions, syncUiContributions } from "../projection";
import { usePlugins } from "../store";
import { defineViewUiPoints, startViewUi } from "../uiPoints";
import { customEditorInput, customEditorTitle, type CustomEditorDecl } from "../views/customEditor";

const svg = '<svg viewBox="0 0 16 16"><path d="M1 1h12v12H1z"/></svg>';
const plugin = {
  id: "presentation",
  name: "Presentation",
  enabled: true,
  status: "active",
  icon: { light: svg, dark: null },
} as PluginInfo;
const decl: CustomEditorDecl = {
  id: "drawing",
  title: "Drawing",
  patterns: ["*.drawing.json"],
  priority: "default",
  titleSuffixes: [".json", ".drawing.json"],
};
const custom = (value = decl): UiContribution => ({
  pluginId: plugin.id,
  point: "customEditors",
  key: value.id,
  decl: value,
});
let stopPoints: () => void;
let stopViews: () => void;
const prior = usePlugins.getState();
beforeEach(() => {
  clearUiContributions();
  usePlugins.setState({ plugins: [plugin], ui: [] });
  setPluginsBackend(createMemoryPluginsBackend([]));
  stopPoints = defineViewUiPoints();
  stopViews = startViewUi(() => {});
});
afterEach(() => {
  clearUiContributions();
  stopViews();
  stopPoints();
  usePlugins.setState(prior);
  setPluginsBackend(null);
});
function publish(items: UiContribution[], owner = plugin) {
  usePlugins.setState({ plugins: [owner], ui: items });
  syncUiContributions(items, [owner]);
}
function kind(name = "pluginEditor") {
  return useContributions.getState().editorKinds.get(name)!;
}

describe("optional custom editor titles", () => {
  it.each([
    ["/p/Mixed.Drawing.JSON", [".json", ".drawing.json"], "Mixed"],
    ["C:\\p\\Mixed.drawing.json", [".drawing.json", ".json"], "Mixed"],
    ["/p/.drawing.json", [".drawing.json", ".json"], ".drawing.json"],
    ["/p/ .drawing.json", [".drawing.json"], " .drawing.json"],
    ["/p/a.json", [".drawing.json"], "a.json"],
    ["/p/a.drawing.json", [], "a.drawing.json"],
  ])("preserves stem and filename identity for %s", (path, suffixes, expected) => {
    const input = customEditorInput(plugin.id, decl, path);
    expect(customEditorTitle(input, suffixes)).toBe(expected);
    expect(input.path).toBe(path);
  });

  it("updates a restored tab when declarations arrive and retains its full-path tooltip", () => {
    const input = customEditorInput(plugin.id, decl, "/p/My.drawing.json");
    const saved = JSON.stringify(input);
    expect(kind().title(input)).toBe("My.drawing.json");
    const revision = useEditorTabTitles.getState().revision;
    publish([custom()]);
    expect(kind().title(input)).toBe("My");
    expect(kind().tooltip?.(input)).toBe("/p/My.drawing.json");
    expect(useEditorTabTitles.getState().revision).toBeGreaterThan(revision);
    expect(JSON.stringify(input)).toBe(saved);
    publish([]);
    expect(kind().title(input)).toBe("My.drawing.json");
  });
});

it.each(["pluginEditor", "pluginView", "pluginContent", "pluginLog"])(
  "identifies the owning plugin in %s tabs",
  (name) => {
    const input = {
      kind: name,
      key: "owned",
      path: "/p/file.drawing.json",
      data: { pluginId: plugin.id, editorId: "drawing", view: "home", title: "Owned", fileName: "file.drawing.json" },
    };
    expect(kind(name).icon?.(input)).toBe(pluginIconName(plugin.id, plugin.icon));
    publish([], { ...plugin, icon: null });
    expect(kind(name).icon?.(input)).not.toMatch(/^ext:pluginIcon/);
  },
);

it("uses default custom editor icons in file trees and updates same-declaration manifest icons", () => {
  const normal = fileIconName("ordinary.json");
  publish([custom()]);
  const first = fileIconName("My.DRAWING.JSON");
  expect(first).toBe(pluginIconName(plugin.id, plugin.icon));
  expect(fileIconName("ordinary.json")).toBe(normal);
  const updated = { ...plugin, icon: { light: svg.replace("M1 1", "M2 2"), dark: null } };
  publish([custom()], updated);
  expect(fileIconName("My.drawing.json")).toBe(pluginIconName(plugin.id, updated.icon));
  expect(fileIconName("My.drawing.json")).not.toBe(first);
  publish([custom({ ...decl, priority: "option" })]);
  expect(fileIconName("My.drawing.json")).toBe(normal);
});

it("preserves explicit file icons and path decorations regardless of fallback registration order", async () => {
  const file: UiContribution = {
    pluginId: plugin.id,
    point: "fileIcons",
    key: "specific",
    decl: { id: "specific", patterns: ["*.drawing.json"], icon: "specific.svg" },
  };
  setPluginsBackend({ ...createMemoryPluginsBackend([]), assets: async () => [["fileIcon/specific/light", svg]] });
  publish([file]);
  await waitFor(() => expect(fileIconName("x.drawing.json")).toBe("ext:fileIcon/presentation/specific"));
  publish([file, custom()]);
  const input = customEditorInput(plugin.id, decl, "/p/x.drawing.json");
  expect(fileIconName("x.drawing.json")).toBe("ext:fileIcon/presentation/specific");
  expect(kind().icon?.(input)).toBe("ext:fileIcon/presentation/specific");
  const removePath = addPathIconProvider((path) => (path === input.path ? "warning" : null));
  try {
    expect(fileIconName("x.drawing.json", input.path!)).toBe("warning");
  } finally {
    removePath();
  }
});

it("keeps explicit view icons for every plugin-owned tab type", () => {
  const view: UiContribution = {
    pluginId: plugin.id,
    point: "views",
    key: "home",
    decl: { id: "home", title: "Home", location: "left", icon: "server" },
  };
  publish([view]);
  for (const name of ["pluginView", "pluginContent", "pluginLog"]) {
    const input: EditorInput = { kind: name, key: name, data: { pluginId: plugin.id, view: "home" } };
    expect(kind(name).icon?.(input)).toBe("server");
  }
});

it("resolves explicit icon providers ahead of later fallbacks and removes each independently", () => {
  const removeSvg = registerExternalIcons([
    ["ext:test-specific", svg],
    ["ext:test-fallback", svg],
  ]);
  const removeExplicit = addFileIconProvider((name) => (name === "unique.x" ? "ext:test-specific" : null));
  const removeFallback = addFileIconProvider((name) => (name === "unique.x" ? "ext:test-fallback" : null), {
    fallback: true,
  });
  try {
    expect(fileIconName("unique.x")).toBe("ext:test-specific");
    removeExplicit();
    expect(fileIconName("unique.x")).toBe("ext:test-fallback");
    removeFallback();
    expect(fileIconName("unique.x")).not.toMatch(/^ext:test-/);
  } finally {
    removeExplicit();
    removeFallback();
    removeSvg();
  }
});
