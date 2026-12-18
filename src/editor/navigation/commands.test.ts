import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ProjectInfo, RemoteSession } from "@/bindings";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { lspDoc } from "@/editor/lsp/lsp";
import type { LspPopup } from "@/editor/lsp/popupStore";
import { registerRelatedProvider, type RelatedItem } from "@/editor/relatedProviders";
import { gotoRelated } from "@/editor/navigation/commands";

const { openFile, openPopup } = vi.hoisted(() => ({
  openFile: vi.fn(),
  openPopup: vi.fn<(popup: LspPopup) => void>(),
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({ openFile }),
  maybeEditorService: () => ({ openFile }),
}));
vi.mock("@/editor/lsp/popupStore", async (original) => ({
  ...(await original<typeof import("@/editor/lsp/popupStore")>()),
  caretAnchor: () => ({ x: 0, y: 0 }),
  openPopup,
}));

const initialProject = useProject.getState();
const initialRemote = useRemote.getState();
const project = (root: string): ProjectInfo => ({ name: root, root, trusted: true, isGit: false, settings: {} });
const remote = (host: string): RemoteSession => ({
  target: { kind: "ssh", config: host },
  host,
  root: "/old",
  os: "linux",
  commands: [],
});
const items: RelatedItem[] = [
  { path: "/old/main.h", group: "Header", line: 2, col: 4 },
  { path: "/old/other.h", group: "Header" },
];
let view: EditorView;
let remove: (() => void) | undefined;
beforeEach(() => {
  useProject.setState({ project: project("/old"), opening: false });
  useRemote.setState({ session: remote("first") });
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: "int main() {}",
      extensions: lspDoc.of({ doc: 1, path: "/old/main.c", language: "c", uiMode: null, readOnly: false }),
    }),
  });
});
afterEach(() => {
  remove?.();
  remove = undefined;
  view.destroy();
  useProject.setState(initialProject, true);
  useRemote.setState(initialRemote, true);
  vi.clearAllMocks();
});

it("opens the related target with its exact location when the context stays current", async () => {
  remove = registerRelatedProvider(async () => items.slice(0, 1));
  await gotoRelated(view);
  expect(openFile).toHaveBeenCalledExactlyOnceWith("/old/main.h", { selection: { line: 2, col: 4 }, focus: true });
  expect(openPopup).not.toHaveBeenCalled();
});

for (const count of [1, 2]) {
  it.each(["project", "same-root-project", "remote", "opening", "destroy", "edit", "selection"])(
    `discards ${count} held related targets after %s changes`,
    async (change) => {
      let resolve!: (items: RelatedItem[]) => void;
      const pending = new Promise<RelatedItem[]>((done) => {
        resolve = done;
      });
      remove = registerRelatedProvider(() => pending);
      const result = gotoRelated(view);
      if (change === "project") useProject.setState({ project: project("/new") });
      if (change === "same-root-project") useProject.setState({ project: project("/old") });
      if (change === "remote") useRemote.setState({ session: remote("second") });
      if (change === "opening") useProject.setState({ opening: true });
      if (change === "destroy") view.destroy();
      if (change === "edit") view.dispatch({ changes: { from: 0, insert: "new " } });
      if (change === "selection") view.dispatch({ selection: { anchor: 1 } });
      resolve(items.slice(0, count));
      await result;
      expect(openFile).not.toHaveBeenCalled();
      expect(openPopup).not.toHaveBeenCalled();
    },
  );
}

it("does not request related targets during an existing project transition", async () => {
  const provider = vi.fn(async () => items);
  remove = registerRelatedProvider(provider);
  useProject.setState({ opening: true });
  await gotoRelated(view);
  expect(provider).not.toHaveBeenCalled();
});

it("rechecks ownership when a retained chooser item is invoked", async () => {
  remove = registerRelatedProvider(async () => items);
  await gotoRelated(view);
  const popup = openPopup.mock.calls[0]?.[0];
  expect(popup?.kind).toBe("list");
  if (popup?.kind !== "list") throw new Error("Expected related-target chooser");
  useProject.setState({ project: project("/new") });
  await popup.items[0]!.run();
  expect(openFile).not.toHaveBeenCalled();
});
