/**
 * The game's assets: the pictures, atlases, sounds, fonts and models it loads, as the engine
 * lists them (`assets.sources`); while no engine says, the files of those kinds in its
 * folder. A picture is shown small at its own pixels, an atlas by its page, a sound, a font
 * and a model by a sign; an atlas or a model opens to what the cook made of it. A press on any
 * shows it in the viewer, where the game is (Enter too; Space for a look). The folder
 * they are in is said in the pane's head when they share one.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { call, commands, type FileEntry } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { AssetOpened, AtlasFace, picture, Thumb, thumbSize } from "./AssetOpen";
import { FindField } from "./FindField";
import { assetOpened } from "./atlasFrame";
import { assetKindOf, fromSources, type AssetKind } from "./assetsCooked";
import { useRecord } from "./record";
import { leftOut } from "./gameFiles";
import { useListWindow } from "./listWindow";
import { useBrought } from "./library";
import { projectFolder } from "./model";
import { useStudio } from "./store";
import look from "./AssetOpen.module.css";
import styles from "./Studio.module.css";

/** How deep under the game's folder assets are looked for. */
const DEPTH = 3;
/** How many are listed at most. */
const MOST = 400;

export interface Asset {
  /** Relative to the game's folder, with forward slashes. */
  path: string;
  name: string;
  kind: AssetKind;
}

/** The assets under `root`, by folder, then name. Pure but for reading the folders. */
export async function listAssets(root: string, read: (path: string) => Promise<FileEntry[]>): Promise<Asset[]> {
  const found: Asset[] = [];
  const walk = async (folder: string, under: string, depth: number) => {
    const entries = await read(folder).catch(() => [] as FileEntry[]);
    for (const e of entries) {
      if (found.length >= MOST || e.hidden || leftOut(e.name, under)) continue;
      const path = under ? `${under}/${e.name}` : e.name;
      if (e.kind === "dir") {
        // oxlint-disable-next-line no-await-in-loop -- the walk reads one folder at a time, which keeps its load on the host bounded
        if (depth < DEPTH) await walk(`${folder}/${e.name}`, path, depth + 1);
        continue;
      }
      const kind = assetKindOf(path);
      if (kind) found.push({ path, name: e.name, kind });
    }
  };
  await walk(root, "", 0);
  const folder = (a: Asset) => a.path.slice(0, Math.max(0, a.path.lastIndexOf("/")));
  return found.sort((a, b) => folder(a).localeCompare(folder(b)) || a.name.localeCompare(b.name));
}

/** The one folder every asset is in, when they share one. */
export function sharedFolder(assets: readonly Asset[]): string | null {
  const folders = new Set(assets.map((a) => a.path.slice(0, Math.max(0, a.path.lastIndexOf("/")))));
  const [only] = folders;
  return folders.size === 1 && only ? only : null;
}

/**
 * The game's assets, as the running engine lists what the game loads, read again when the game
 * is loaded again and when files are brought in; from its folder while no engine says. Null until read.
 */
export function useAssets(): Asset[] | null {
  const project = useStudio((s) => s.project);
  const ready = useStudio((s) => s.phase === "ready");
  const reloads = useStudio((s) => s.reloads.length);
  const brought = useBrought((s) => s.times);
  const recorded = useRecord((s) => s.phase);
  const [assets, setAssets] = useState<{ of: string; found: Asset[] } | null>(null);
  useEffect(() => {
    if (!project) return;
    let current = true;
    const listed = ready
      ? call(commands.engineRead("assets.sources", "{}")).then(
          (said) => fromSources(JSON.parse(said)),
          () => null,
        )
      : Promise.resolve(null);
    void listed
      .then(async (found) => {
        const disk = await listAssets(projectFolder(project), (path) => call(commands.fsReadDir(path)));
        return found
          ? [...found, ...disk.filter((a) => a.kind === "run" && !found.some((f) => f.path === a.path))]
          : disk;
      })
      .then((found) => current && setAssets({ of: project, found }));
    return () => {
      current = false;
    };
  }, [project, ready, reloads, brought, recorded]);
  return assets && assets.of === project ? assets.found : null;
}

/** Tiles a row, as the frame has them, and a row's height with the space under it. */
const PER_ROW = 4;
const ROW_PITCH = 76;

/** The assets as tiles of 52, a Find field over them that keeps those whose path has its words. */
export function AssetsPane({
  assets,
  chosen: given,
  onChoose,
}: {
  assets: Asset[] | null;
  /** The tile shown as chosen, when the pane's owner says which (the Animation layout's picture). */
  chosen?: string | null;
  /** Told of a press on a tile, with its path. */
  onChoose?: (path: string) => void;
}) {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const [own, setChosen] = useState<string | null>(null);
  const chosen = given !== undefined ? given : own;
  const [query, setQuery] = useState("");
  // The atlas or model opened in place of the tiles; never in the Animation layout, where a press picks the sheet.
  const [opened, setOpened] = useState<{ of: string | null; path: string } | null>(null);
  // When a tile last opened in the pane: its double press lands on the pane that took its place.
  const openedAt = useRef(0);
  const open =
    opened && opened.of === project && !onChoose && assets?.some((a) => a.path === opened.path) ? opened.path : null;
  const openKind = open ? assetKindOf(open) : null;
  // "Open in the viewer" (its button in the pane's head, its key) shows the one open here.
  useEffect(() => {
    assetOpened(open);
    return () => assetOpened(null);
  }, [open]);
  const folder = assets ? sharedFolder(assets) : null;
  const words = query.trim().toLowerCase();
  const shown = useMemo(() => assets?.filter((a) => !words || a.path.toLowerCase().includes(words)), [assets, words]);
  // Only the rows of tiles in view are drawn (listWindow.ts): ten thousand assets cost what the rows in view cost.
  const box = useRef<HTMLDivElement>(null);
  const linesAt = useRef<HTMLDivElement>(null);
  const rowKeys = useMemo(
    () => Array.from({ length: Math.ceil((shown?.length ?? 0) / PER_ROW) }, (_, i) => shown![i * PER_ROW]!.path),
    [shown],
  );
  const view = useListWindow(box, linesAt, rowKeys, ROW_PITCH);
  return (
    <div
      className={styles.assets}
      role="region"
      aria-label={tx("Assets")}
      // A double press on an atlas's or a model's tile: the first opened it here, the second shows it in the viewer.
      onDoubleClick={() => {
        if (open && Date.now() - openedAt.current < 700) void executeAction("studio.viewer.open", { path: open });
      }}
    >
      <FindField
        query={query}
        setQuery={setQuery}
        label={tx("Find an asset")}
        placeholder={folder ? tx`Find in ${folder}` : tx("Find")}
      />
      {open ? (
        <div
          className={openKind === "atlas" ? `${styles.assetGrid} ${look.opened}` : styles.assetGrid}
          role="group"
          aria-label={open}
          data-opened={open}
        >
          <AssetOpened path={open} words={words} onBack={() => setOpened(null)} />
        </div>
      ) : (
        <div className={styles.assetRows} role="listbox" aria-label={tx("Assets")} ref={box}>
          <div ref={linesAt}>
            <div style={{ height: view.before }} />
            {rowKeys.slice(view.first, view.last).map((key, i) => (
              <div key={key} className={styles.assetRow} data-line={view.first + i}>
                {(shown ?? []).slice((view.first + i) * PER_ROW, (view.first + i + 1) * PER_ROW).map((a) => (
                  <div
                    key={a.path}
                    role="option"
                    aria-selected={chosen === a.path}
                    className={styles.asset}
                    title={a.path}
                    data-asset={a.path}
                    data-kind={a.kind}
                    tabIndex={-1}
                    // A double press shows any of them in the viewer, an atlas or a model too.
                    onDoubleClick={() => {
                      if (onChoose) return;
                      void executeAction("studio.viewer.open", { path: a.path, list: shown?.map((s) => s.path) });
                    }}
                    onClick={() => {
                      setChosen(a.path);
                      onChoose?.(a.path);
                      if (onChoose) return;
                      // An atlas or a model opens here, to its frames or its parts, and the game stays in the
                      // middle with its dock (the main frame's F-atlas and F-model): a frame pressed here is put
                      // on the thing that draws it, and the dock says so.
                      if (a.kind === "atlas" || a.kind === "model") {
                        openedAt.current = Date.now();
                        return setOpened({ of: project, path: a.path });
                      }
                      // Anything else is shown large in the middle, where the game is; the arrows go through these tiles.
                      void executeAction("studio.viewer.open", { path: a.path, list: shown?.map((s) => s.path) });
                    }}
                    onKeyDown={(e) => {
                      if (onChoose || (e.key !== "Enter" && e.key !== " ")) return;
                      e.preventDefault();
                      setChosen(a.path);
                      if (e.key === "Enter" && (a.kind === "atlas" || a.kind === "model"))
                        return setOpened({ of: project, path: a.path });
                      void executeAction("studio.viewer.open", {
                        path: a.path,
                        list: shown?.map((s) => s.path),
                        quick: e.key === " ",
                      });
                    }}
                  >
                    <span className={styles.assetFace}>
                      {a.kind === "picture" && project ? (
                        <Picture path={`${projectFolder(project)}/${a.path}`} />
                      ) : a.kind === "atlas" ? (
                        <AtlasFace path={a.path} />
                      ) : a.kind === "model" ? (
                        <Icon name="thing" className={look.sign} />
                      ) : a.kind === "run" ? (
                        <Icon name="play" className={look.sign} />
                      ) : a.kind === "sound" ? (
                        <Icon name="wave" className={look.sign} />
                      ) : (
                        <b className={styles.assetFont}>Aa</b>
                      )}
                    </span>
                    <span className={styles.assetName}>{a.name}</span>
                  </div>
                ))}
              </div>
            ))}
            <div style={{ height: view.after }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** A picture at its own pixels, smaller only when it does not fit its tile, as the frame's tiles draw one. */
function Picture({ path }: { path: string }) {
  const [image, setImage] = useState<{ of: string; image: HTMLImageElement | null } | null>(null);
  useEffect(() => {
    let current = true;
    void picture(path).then((image) => current && setImage({ of: path, image }));
    return () => {
      current = false;
    };
  }, [path]);
  const shown = image?.of === path ? image.image : null;
  return shown ? <Thumb source={shown} n={thumbSize(shown.naturalWidth, shown.naturalHeight)} /> : null;
}
