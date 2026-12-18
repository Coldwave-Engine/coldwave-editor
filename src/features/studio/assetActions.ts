/**
 * The assets' actions: the game's files opened large in the dock, read again, a file picked or
 * opened, where the browser looks, how it sorts and shows them, and files brought in and taken
 * out again. Each control of the assets runs one of these.
 */
import type { StudioAction } from "./actions";
import { executeAction } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { toggleDock, useDock } from "./dock";
import { KINDS, type FileKind, type SortBy } from "./gameFiles";
import {
  bringIn,
  loadLibrary,
  pickFile,
  showPlace,
  sortLibrary,
  undoBringIn,
  viewLibrary,
  type Place,
} from "./library";
import { editorService } from "@/workbench/contributions";
import { setStudioLayout } from "./layout";
import { PROJECT_CONTEXT, projectPath } from "./model";
import { refreshCosts as countExport } from "./ship";
import { openScene, useStudio } from "./store";
import { viewKindOf } from "./viewer";
import { viewerActions } from "./viewerActions";
import { makeActions } from "./make/makeActions";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

export function assetActions(): StudioAction[] {
  return [
    {
      id: "studio.assets.show",
      title: "Show the assets",
      sentence: "Show the assets",
      description:
        "Opens the game's files large in the dock under the game, and shuts them again: its folders and the kinds of its files, every file drawn as what it is, what uses each and where.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (useDock.getState().panel === "assets") pickFile(null);
        toggleDock("assets");
      },
    },
    {
      id: "studio.assets.read",
      title: "Read the game's files again",
      sentence: "Read the game's files again",
      category: "Game",
      when: PROJECT_CONTEXT,
      // And what each adds to the download, as the engine counts the export.
      run: async () => {
        await Promise.all([loadLibrary(), countExport()]);
      },
    },
    {
      id: "studio.assets.pick",
      title: "Pick a file of the game",
      description:
        "Shows a file of the game in the inspector: what it is, what uses it and where that is written, its size and when it changed. Argument: { path }, the file's path in the game's folder.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const path = record(arg)?.path;
        if (typeof path === "string") pickFile(path);
      },
    },
    {
      id: "studio.assets.open",
      title: "Open a file of the game",
      description:
        "Opens a file of the game where it is read: a scene in the game, a script or another text in Code, a picture, a sound, a font, a model or any other file that is not text in the viewer. Argument: { path }, the file's path in the game's folder, { list }, the paths the viewer's arrows go through, and { quick: true } for a look Space shuts.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const path = record(arg)?.path;
        const project = useStudio.getState().project;
        const full = project && typeof path === "string" ? projectPath(project, path) : null;
        if (!full || typeof path !== "string") return;
        if (useStudio.getState().info?.scenes?.includes(path)) return openScene(path);
        if (/\.(luau|toml|txt|md|json)$/i.test(path)) {
          setStudioLayout("code");
          await editorService().openFile(full, { focus: true });
          return;
        }
        if (viewKindOf(path))
          return executeAction("studio.viewer.open", { path, list: record(arg)?.list, quick: record(arg)?.quick });
        await call(commands.fsOpenWithSystem(full)).catch(() => undefined);
      },
    },
    {
      id: "studio.assets.place",
      title: "Show a folder or a kind of the game's files",
      description:
        'Shows the files of one folder of the game, of one kind, or those nothing uses. Argument: { folder } ("" for every file), { kind } (sheet, picture, tileset, sound, font, scene or script) or { unused: true }.',
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const a = record(arg);
        const kind = KINDS.find(([k]) => k === a?.kind)?.[0];
        const place: Place | null =
          typeof a?.folder === "string"
            ? { folder: a.folder }
            : kind
              ? { kind: kind as FileKind }
              : a?.unused === true
                ? { unused: true }
                : null;
        if (place) showPlace(place);
      },
    },
    {
      id: "studio.assets.sort",
      title: "Order the game's files",
      description:
        "Orders the files: the last changed first, by name, by kind, or the largest first. Argument: { by }, one of changed, name, kind and size.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        // The menu's rows give the order's name alone (assetsSort.ts).
        const by = typeof arg === "string" ? arg : record(arg)?.by;
        if (by === "changed" || by === "name" || by === "kind" || by === "size") sortLibrary(by as SortBy);
      },
    },
    {
      id: "studio.assets.view",
      title: "Show the game's files as pictures or a list",
      description: "Argument: { view }, pictures or list.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const view = record(arg)?.view;
        if (view === "pictures" || view === "list") viewLibrary(view);
      },
    },
    {
      id: "studio.assets.bringIn",
      title: "Bring a file into the game",
      sentence: "Bring a file into the game",
      description:
        "Copies pictures, sounds and fonts from outside into the game's folder, each where its kind lives (art/, sounds/, fonts/ when the game has them), and picks the first. With no argument, asks which. Argument: { paths }, the files' paths.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: ({ arg }) => {
        const paths = record(arg)?.paths;
        return bringIn(Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string") : undefined);
      },
    },
    {
      id: "studio.assets.undoBringIn",
      title: "Take out the files brought in",
      sentence: "Take out the files just brought in",
      description: "Takes the files brought in last out of the game's folder again.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => undoBringIn(),
    },
    ...viewerActions(),
    // Make's steps: open, ask, pick, keep, let go, the credits.
    ...makeActions(),
  ];
}
