/**
 * The asset viewer: one file of the game shown in the middle pane, in place of the game, which
 * stays as it was underneath. Every way to a file that is not text comes here (Code's files,
 * Assets, the dock, Find, a script's or the Inspector's reference): a picture, an atlas, a
 * sound, a font or a model is shown as what it is, and any other file that is not text says
 * so calmly, never as its bytes. Looking changes nothing: no file is written, the game is not
 * stepped. Opened with the list it was opened from, so the arrows go through that list.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { registerExternalFileOpenHandler } from "@/workbench/contributions";
import { assetKindOf, type AssetKind } from "./assetsCooked";
import { useLibrary } from "./library";
import { setStudioLayout, useStudioLayout, type StudioLayout } from "./layout";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";

/** What the viewer shows a file as; "other" is a file that is not text and none of the rest. */
export type ViewKind = AssetKind | "other";

/** A file the text editor opens: a script, a scene, the project file and other words. */
const TEXT =
  /\.(luau|lua|toml|cs|txt|md|json|ya?ml|csv|tsv|ini|cfg|xml|html?|css|js|mjs|ts|glsl|wgsl|frag|vert|svg|gitignore|gitattributes|editorconfig|log|sh)$/i;

/** How the viewer shows `path`; null for a file the text editor opens. A name with no ending is text. */
export function viewKindOf(path: string): ViewKind | null {
  const kind = assetKindOf(path);
  if (kind) return kind;
  const name = path.replace(/^.*[\\/]/, "");
  if (TEXT.test(name) || !/\.[^.]+$/.test(name)) return null;
  return "other";
}

export interface ViewerState {
  /** The file shown, relative to the game's folder; null: the viewer is shut. */
  path: string | null;
  /** The files the arrows go through, in the order of the list it was opened from. */
  list: string[];
  /** Opened by Space for a look: Space shuts it again where nothing plays. */
  quick: boolean;
  /** The layout it was opened from, given back when it shuts. */
  from: StudioLayout | null;
  /** When it was asked for (performance.now()): how long the first picture took is measured from it. */
  asked: number;
}

const shut: ViewerState = { path: null, list: [], quick: false, from: null, asked: 0 };

export const useViewer = create<ViewerState>(() => shut);

/** Shows `path` in the viewer; `list` (with `path` in it) is what the arrows go through. */
export function openViewer(path: string, { list, quick = false }: { list?: readonly string[]; quick?: boolean } = {}) {
  const was = useViewer.getState();
  const layout = useStudioLayout.getState().layout;
  // The viewer stands where the game is: from Code it opens over the Game layout and gives Code back on Esc.
  const from = was.path && layout !== "code" ? was.from : layout;
  if (layout === "code") setStudioLayout("studio");
  // With no list, the game's files as the library lists them.
  const given = (list ?? useLibrary.getState().files?.map((f) => f.path) ?? []).filter((p) => viewKindOf(p) !== null);
  useViewer.setState({
    path,
    list: given.includes(path) ? given : [path],
    quick,
    from,
    asked: performance.now(),
  });
}

export function closeViewer() {
  const { path, from } = useViewer.getState();
  if (!path) return;
  useViewer.setState(shut);
  if (from === "code") setStudioLayout("code");
}

/** The next file of the list (or the one before, with -1), round at the ends. */
export function stepViewer(by: 1 | -1) {
  const { path, list } = useViewer.getState();
  if (!path || list.length < 2) return;
  const at = list.indexOf(path);
  const next = list[(at + by + list.length) % list.length]!;
  useViewer.setState({ path: next, asked: performance.now() });
}

/** A full path as the game's own file, when it is one the viewer shows. */
function gameFile(full: string): string | null {
  const project = useStudio.getState().project;
  if (!project) return null;
  const rel = relativeTo(projectFolder(project), full);
  return rel && viewKindOf(rel) ? rel : null;
}

/**
 * Every way the editor opens a file asks this first: a file of the game that is not text opens
 * in the viewer, never as an editor of its bytes. A file with an ending nobody knows is looked
 * at: one that reads as text goes on to the text editor.
 */
export function installViewer(): () => void {
  // Another game opened, or the game shut: the viewer shuts with it.
  const unwatch = useStudio.subscribe((s, was) => {
    if (s.project !== was.project && useViewer.getState().path) useViewer.setState(shut);
  });
  const unhandle = registerExternalFileOpenHandler({
    id: "studio.viewer",
    order: 0,
    matches: (path) => gameFile(path) !== null,
    open: async (path) => {
      const rel = gameFile(path);
      if (!rel) return false;
      if (viewKindOf(rel) === "other") {
        const probe = await call(commands.fsProbe(path)).catch(() => null);
        if (probe && !probe.binary) return false;
      }
      openViewer(rel);
      return true;
    },
  });
  return () => {
    unwatch();
    unhandle();
  };
}
