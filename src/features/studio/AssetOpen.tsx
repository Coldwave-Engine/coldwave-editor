/**
 * An atlas or a model opened in the Assets tab, as the engine's cook answers it
 * (`assets.cooked`): an atlas's frames as tiles, each cut from its page by its rectangle, with
 * its name and its x y w h, and the page's width × height in the head; a model's parts, each
 * with its material, vertices, triangles and those the cook left out. An atlas's tile in the
 * list shows its page. The pixels are the game's own files, placed where the engine says.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { atlasSource, frameFiles, meshCount, useCooked, wideFrame, type Cooked, type Frame } from "./assetsCooked";
import { projectFolder } from "./model";
import { executeAction } from "@/platform/actions";
import { useShallow } from "zustand/react/shallow";
import { pickedText } from "./atlasFrame";
import { useStudio } from "./store";
import { ModelPaint } from "./ModelPaint";
import look from "./AssetOpen.module.css";

/** A picture of the game's folder, loaded; null when it cannot be read. */
export async function picture(path: string): Promise<HTMLImageElement | null> {
  const url = await call(commands.fsReadImage(path)).catch(() => null);
  if (!url) return null;
  const image = new Image();
  image.src = url;
  return image.decode().then(
    () => image,
    () => null,
  );
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (g) g.imageSmoothingEnabled = false;
  return { c, g };
}

/** The atlas's page as the engine packed it: its sheet, or each frame's own file at its rectangle. */
async function drawPage(root: string, path: string, cooked: Cooked): Promise<HTMLCanvasElement | null> {
  const { picture: size, frames } = cooked;
  if (!size || !frames) return null;
  const text = await call(commands.fsReadText(`${root}/${path}`)).catch(() => null);
  const source = text === null ? null : atlasSource(text, path.slice(0, Math.max(0, path.lastIndexOf("/"))));
  if (!source) return null;
  const { c, g } = canvas(size.width, size.height);
  if (!g) return null;
  if ("sheet" in source) {
    const sheet = await picture(`${root}/${source.sheet}`);
    // The page is the sheet itself when they are one size; else where its frames went is not said.
    if (!sheet || sheet.naturalWidth !== size.width || sheet.naturalHeight !== size.height) return null;
    g.drawImage(sheet, 0, 0);
    return c;
  }
  for (const f of frames) {
    for (const file of frameFiles(source.patterns, f.name)) {
      // oxlint-disable-next-line no-await-in-loop -- one file read at a time, in order; the loop stops or skips by what each read finds
      const own = await picture(`${root}/${file}`);
      if (!own) continue;
      g.drawImage(own, f.x, f.y, f.w, f.h);
      break;
    }
  }
  return c;
}

export function usePage(path: string, cooked: Cooked | "refused" | null): HTMLCanvasElement | null {
  const project = useStudio((s) => s.project);
  const [page, setPage] = useState<{ of: Cooked; c: HTMLCanvasElement | null } | null>(null);
  useEffect(() => {
    if (!project || !cooked || cooked === "refused") return;
    let current = true;
    void drawPage(projectFolder(project), path, cooked).then((c) => current && setPage({ of: cooked, c }));
    return () => {
      current = false;
    };
  }, [project, path, cooked]);
  return page && page.of === cooked ? page.c : null;
}

/**
 * `source` drawn on a square of `n` pixels at its own pixels, smaller only when it does not
 * fit, centred; the tile shows the square at 52, pixel for pixel larger.
 */
export function Thumb({
  source,
  n,
  tall = n,
  cut,
}: {
  source: HTMLCanvasElement | HTMLImageElement | null;
  /** How wide the drawing is, and how tall when not said. */
  n: number;
  tall?: number;
  cut?: Frame;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, n, tall);
    if (!source) return;
    const [sx, sy, sw, sh] = cut
      ? [cut.x, cut.y, cut.w, cut.h]
      : "naturalWidth" in source
        ? [0, 0, source.naturalWidth, source.naturalHeight]
        : [0, 0, source.width, source.height];
    const k = Math.min(1, (n - 4) / sw, (tall - 4) / sh);
    const w = Math.round(sw * k);
    const h = Math.round(sh * k);
    g.drawImage(source, sx, sy, sw, sh, Math.round((n - w) / 2), Math.round((tall - h) / 2), w, h);
  }, [source, n, tall, cut]);
  return <canvas ref={ref} width={n} height={tall} className={look.thumb} aria-hidden="true" />;
}

/** The square a picture's tile draws it on: 34, or 26 for a picture of at most 20 a side. */
export const thumbSize = (w: number, h: number) => (w > 20 || h > 20 ? 34 : 26);

/** An atlas's tile in the list: its page. */
export function AtlasFace({ path }: { path: string }) {
  const cooked = useCooked(path);
  const page = usePage(path, cooked);
  return <Thumb source={page} n={page ? thumbSize(page.width, page.height) : 34} />;
}

/** What the cook made of an atlas or a model, in a few words: "8 frames · 128 × 24", "1 mesh · 2 parts". */
export function useCookedWords(cooked: Cooked | "refused" | null): string | null {
  const tx = useTx();
  if (!cooked || cooked === "refused" || cooked.problem) return null;
  if (cooked.parts) {
    const [meshes, parts] = [meshCount(cooked.parts), cooked.parts.length];
    return `${meshes === 1 ? tx("1 mesh") : tx`${meshes} meshes`} · ${parts === 1 ? tx("1 part") : tx`${parts} parts`}`;
  }
  if (!cooked.frames) return null;
  const frames = cooked.frames.length;
  const size = cooked.picture ? ` · ${cooked.picture.width} × ${cooked.picture.height}` : "";
  return `${frames === 1 ? tx("1 frame") : tx`${frames} frames`}${size}`;
}

/** An atlas or a model on a tile of the assets browser: its page or its sign, and the cook's words under it. */
export function CookedFace({
  path,
  kind,
  say,
}: {
  path: string;
  kind: "atlas" | "model";
  say: (words: string | null) => void;
}) {
  const cooked = useCooked(path);
  const words = useCookedWords(cooked);
  useEffect(() => say(words), [say, words]);
  const page = usePage(path, kind === "atlas" ? cooked : null);
  // The page at its own pixels in the tile's picture, as the browser draws a picture.
  return kind === "atlas" ? (
    <span className={look.page}>
      <Thumb source={page} n={102} tall={62} />
    </span>
  ) : (
    <Icon name="thing" className={look.sign} />
  );
}

function Head({ name, says, onBack, path }: { name: string; says: string; onBack: () => void; path?: string }) {
  const tx = useTx();
  return (
    <div className={look.head}>
      <button type="button" className={kit.ib} aria-label={tx("All assets")} title={tx("All assets")} onClick={onBack}>
        <Icon name="cr" small className={look.back} />
      </button>
      <b className={look.name}>{name}</b>
      <span className={kit.grow} />
      <span className={`${kit.mn} ${kit.q} ${look.says}`}>{says}</span>
      {path && (
        // The way to the viewer from here: the same file, large, where the game is.
        <button
          type="button"
          className={kit.ib}
          aria-label={tx("Open in the viewer")}
          title={[tx("Open in the viewer"), shortcutLabel("studio.assets.viewOpened")].filter(Boolean).join("  ")}
          onClick={() => void executeAction("studio.assets.viewOpened", { path })}
        >
          <Icon name="into" small />
        </button>
      )}
    </div>
  );
}

/** An atlas or a model, opened: what the cook made of it; `words` keeps the frames whose name has them. */
export function AssetOpened({ path, words, onBack }: { path: string; words: string; onBack: () => void }) {
  const tx = useTx();
  const cooked = useCooked(path);
  const page = usePage(path, cooked);
  const said = useCookedWords(cooked);
  const drawn = useStudio(
    useShallow((s) => {
      const atlas = pickedText(s, "Sprite", "image");
      return atlas ? { atlas, frame: pickedText(s, "Sprite", "frame") } : null;
    }),
  );
  const name = path.replace(/^.*\//, "");
  if (cooked === null) return <Head name={name} says="" onBack={onBack} path={path} />;
  if (cooked === "refused" || cooked.problem) {
    return (
      <>
        <Head name={name} says="" onBack={onBack} path={path} />
        <p className={look.problem} role="alert">
          <Icon name="warn" small />
          <span>{cooked === "refused" ? tx("The engine does not say what this file holds.") : cooked.problem}</span>
        </p>
      </>
    );
  }
  if (cooked.parts) {
    return (
      <>
        <Head name={name} says={said ?? ""} onBack={onBack} path={path} />
        <div className={look.parts} role="table" aria-label={tx`The parts of ${name}`}>
          <div role="row" className={look.row}>
            <span role="columnheader">{tx("Part")}</span>
            <span role="columnheader">{tx("Vertices")}</span>
            <span role="columnheader">{tx("Triangles")}</span>
            <span role="columnheader">{tx("Left out")}</span>
          </div>
          {cooked.parts.map((p) => (
            <Fragment key={p.part}>
              <div role="row" className={look.row}>
                <b role="cell">
                  {p.mesh} · {p.part}
                  <small>{p.material}</small>
                </b>
                <i role="cell">{p.vertices}</i>
                <i role="cell">{p.triangles}</i>
                <i role="cell">{p.left_out}</i>
              </div>
              {p.paint && (
                <div role="row" className={look.row}>
                  <div role="cell" aria-colspan={4} className={look.paint}>
                    <ModelPaint paint={p.paint} />
                  </div>
                </div>
              )}
            </Fragment>
          ))}
        </div>
      </>
    );
  }
  const frames = (cooked.frames ?? []).filter((f) => !words || f.name.toLowerCase().includes(words));
  // A press puts the frame on the thing that draws the atlas; the picked one's own frame is pressed.
  const shown = drawn?.atlas === path ? drawn.frame : null;
  return (
    <>
      <Head
        name={name}
        says={cooked.picture ? `${cooked.picture.width} × ${cooked.picture.height}` : ""}
        onBack={onBack}
        path={path}
      />
      {frames.map((f) => (
        <button
          type="button"
          key={f.name}
          className={look.frame}
          data-frame={f.name}
          aria-pressed={shown === f.name}
          title={tx`Show ${f.name}`}
          style={wideFrame(f) ? { gridColumn: "1 / -1" } : undefined}
          onClick={() => void executeAction("studio.atlas.frame", { atlas: path, frame: f.name })}
        >
          <Thumb source={page} n={34} cut={f} />
          <span className={look.frameName}>{f.name}</span>
          <small className={look.rect}>
            {f.x} {f.y} {f.w} {f.h}
          </small>
        </button>
      ))}
    </>
  );
}
