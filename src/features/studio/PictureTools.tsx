/**
 * What floats over the game's picture: the tools strip at the top (what a press and a drag
 * on the picked thing do, painting its tiles, framing it), what the picture shows besides
 * the game at the top right, the scene and how close it is looked at in the top left, and
 * what the last step cost in the bottom right. Each button is an action of the registry,
 * with its name and key on hover.
 */
import { useEffect, useState, type RefObject } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { useTool, type Hand } from "./handles";
import { Icon, type IconName } from "@/ui/kit/Icon";
import { useLens } from "./lens";
import { useDrawn } from "./Layers";
import { useAxes } from "./move3d";
import { useNarrow } from "./narrow";
import { useOwnEye } from "./ownEye";
import { usePaint, type PaintTool } from "./paint";
import { is3D, isFlatOnly, whyNotIn3D } from "./space";
import { useStudio } from "./store";
import { sceneName } from "./stop";
import { type Rect, useCamera, useShown, useView } from "./view";
import { ViewCorner } from "./ViewMenu";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./Surface.module.css";

/** Whether some thing has a map part, worked out once for each list of what draws each thing. */
const mapsIn = new WeakMap<object, boolean>();
function hasMaps(drawers: Record<string, string[]>): boolean {
  let has = mapsIn.get(drawers);
  if (has === undefined) mapsIn.set(drawers, (has = Object.values(drawers).some((parts) => parts.includes("Tilemap"))));
  return has;
}

/** A button of a strip: an action, its icon, its name and key on hover. */
export function ToolButton({
  action,
  icon,
  name,
  on,
  off = false,
  why,
}: {
  action: string;
  icon: IconName;
  name: string;
  on?: boolean;
  off?: boolean;
  /** Why it cannot be used now, in words: said on hover in place of its name. */
  why?: string;
}) {
  const tx = useTx();
  const key = shortcutLabel(action);
  return (
    <button
      type="button"
      className={kit.ib}
      aria-label={tx(name)}
      title={why ?? (key ? `${tx(name)}  ${key}` : tx(name))}
      aria-pressed={on}
      disabled={off}
      data-action={action}
      onClick={() => void executeAction(action)}
    >
      <Icon name={icon} />
    </button>
  );
}

const TOOLS: [tool: Hand, icon: IconName, name: string][] = [
  ["select", "pick", "Select"],
  ["move", "move", "Move"],
  ["rotate", "turn", "Turn"],
  ["scale", "size", "Size"],
];

const PAINT_TOOLS: [PaintTool, string, IconName, string][] = [
  ["brush", "studio.tiles.brush", "brush", "Paint tiles"],
  ["erase", "studio.tiles.erase", "erase", "Erase"],
  ["fill", "studio.tiles.fill", "fill", "Fill"],
  ["rect", "studio.tiles.rectangle", "rect", "Rectangle"],
];

/** What a press and a drag on the picked thing do, painting its tiles, and framing it. */
export function ToolStrip() {
  const tx = useTx();
  const tool = useTool((s) => s.tool);
  const playing = useStudio((s) => s.playing);
  // The painter's tools paint the picked thing's map, else a map of the scene: there while one is.
  // Only a thing with a map can draw one: a game without is never asked the whole picture here.
  const maps = useStudio((s) => hasMaps(s.drawers));
  const drawn = useDrawn(maps);
  const tiles =
    useStudio((s) => s.values.some((c) => c.component === "Tilemap")) ||
    Boolean(drawn?.some((b) => b.kind === "Tilemap"));
  const painting = usePaint((s) => s.entity !== null);
  const paintTool = usePaint((s) => s.tool);
  // A picture column under 700: the strip keeps the tool in hand and a "…" that shows the others.
  const tight = useNarrow((s) => s.tight);
  const [open, setOpen] = useState(false);
  // A 3D game: the tools that mean something on a 2D picture only are off, each saying why,
  // and the hand is the one that only picks.
  const solid = useStudio((s) => is3D(s.components));
  const own = useAxes((s) => s.own);
  const eye = useOwnEye((s) => s.has === true);
  useEffect(() => {
    if ((solid && isFlatOnly(tool)) || (tool === "orbit" && !(solid && eye))) useTool.setState({ tool: "select" });
  }, [solid, tool, eye]);
  return (
    <div
      className={clsx(kit.float, styles.tools)}
      role="toolbar"
      aria-label={tx("Tools")}
      data-over-picture=""
      data-tight={tight && !open ? "" : undefined}
    >
      {TOOLS.map(([id, icon, name]) => (
        <ToolButton
          key={id}
          action={`studio.tool.${id}`}
          icon={icon}
          name={name}
          on={!painting && tool === id}
          off={playing || (solid && isFlatOnly(id))}
          why={solid && isFlatOnly(id) ? whyNotIn3D(id) : undefined}
        />
      ))}
      {/* A 3D game: whether the handles run along the world's axes or the thing's own. */}
      {solid && (
        <ToolButton
          action="studio.axes.own"
          icon="depth-axes"
          name={
            own
              ? "Handles along the thing's own axes; press for the world's"
              : "Handles along the world's axes; press for the thing's own"
          }
          on={own}
          off={playing}
        />
      )}
      <span className={kit.gap} />
      {/* The painter's four: each paints the picked thing's map, else a map of the scene. Tiles
          lie flat on a 2D picture: a 3D game has none of the four. */}
      {!solid &&
        PAINT_TOOLS.map(([id, action, icon, name]) => (
          <ToolButton
            key={id}
            action={action}
            icon={icon}
            name={name}
            on={painting && paintTool === id}
            off={playing || (!painting && !tiles)}
          />
        ))}
      {!solid && <span className={kit.gap} />}
      {/* Framing the picked thing is F and in the command search; the strip ends with the hands. */}
      <ToolButton
        action="studio.tool.measure"
        icon="rule"
        name="Measure"
        on={!painting && tool === "measure"}
        off={playing || solid}
        why={solid ? whyNotIn3D("measure") : undefined}
      />
      <ToolButton
        action="studio.tool.why"
        icon="why"
        name="Why is this pixel like this?"
        on={!painting && tool === "why"}
        off={playing}
      />
      {/* Orbit goes round the picture from an eye of the editor's own: there only with an engine that draws from one. */}
      {solid && eye && (
        <ToolButton
          action="studio.tool.orbit"
          icon="depth-orbit"
          name="Orbit"
          on={!painting && tool === "orbit"}
          off={playing}
        />
      )}
      <ToolButton action="studio.tool.pan" icon="hand" name="Pan" on={!painting && tool === "pan"} off={playing} />
      {tight && (
        <button
          type="button"
          className={clsx(kit.ib, styles.toolsMore)}
          aria-label={tx("The other tools")}
          title={tx("The other tools")}
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
        >
          <Icon name="more" />
        </button>
      )}
    </div>
  );
}

/** World units as the frame writes a size: whole, or to one place when smaller than ten. */
const size = (n: number) => (Math.abs(n) >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));

/**
 * The corner's title, in the frame's form: the scene, its camera's size in the world, and how to
 * zoom; led, while the view is closer or wider than the camera's, by how much of the world it
 * shows (`zoom`, the lens's, divides it) and that pressing fits the camera again.
 */
export function cornerTitle(
  tx: ReturnType<typeof useTx>,
  scene: string | null,
  camera: Rect | null,
  shown: Rect | null,
  zoom: number | null,
): string {
  const room = scene ?? tx("the scene");
  const width = camera ? size(camera.right - camera.left) : null;
  const height = camera ? size(camera.top - camera.bottom) : null;
  const rest = camera
    ? tx`${room}, its camera ${width} × ${height}. Zoom: wheel or pinch on the picture; 1 to 4; F frames the selection; 0 the room`
    : tx`${room}. Zoom: wheel or pinch on the picture; 1 to 4; F frames the selection; 0 the room`;
  if (zoom === null || !shown) return rest;
  const across = size((shown.right - shown.left) / zoom);
  const high = size((shown.top - shown.bottom) / zoom);
  return `${tx`Showing ${across} × ${high} of the world; press to fit the camera.`} ${rest}`;
}

/**
 * How many of the screen's pixels one of the game's takes, in the rulers' corner ("200%", or
 * "fit 82%" for a game larger than the stage); pointed at, the scene, its camera's size in the
 * world and how to zoom. Looked at closer or wider than the camera's, it is a button that fits
 * the camera's picture again, and says how much of the world it shows.
 */
export function ZoomCorner({ frame }: { frame: RefObject<HTMLDivElement | null> }) {
  // A 3D game's corner says its view; what follows a flat camera's rectangle with each picture
  // (FlatCorner) is not drawn again for it with every picture of a moving camera.
  const solid = useStudio((s) => is3D(s.components));
  return solid ? <ViewCorner /> : <FlatCorner frame={frame} />;
}

function FlatCorner({ frame }: { frame: RefObject<HTMLDivElement | null> }) {
  const tx = useTx();
  const scene = useStudio((s) => s.scene);
  const picture = useStudio((s) => s.picture);
  const zoom = useLens((s) => s.zoom);
  // Wider than the camera's view is further out than fitted: the same button back.
  const wide = useView((s) => s.wide);
  const camera = useCamera();
  const shown = useShown();
  const [share, setShare] = useState<number | null>(null);
  useEffect(() => {
    const pic = frame.current;
    if (!pic || !picture) return;
    const say = () => setShare(pic.offsetWidth ? Math.round((pic.offsetWidth / picture.width) * 100) : null);
    say();
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(say) : null;
    watcher?.observe(pic);
    return () => watcher?.disconnect();
  }, [frame, picture, zoom]);
  if (!picture || share === null) return null;
  const title = cornerTitle(tx, sceneName(scene), camera, shown, zoom > 1 || wide ? zoom : null);
  return zoom > 1 || wide ? (
    <button
      type="button"
      className={styles.zoomCorner}
      data-over-picture=""
      data-testid="studio-picture-tag"
      title={title}
      onClick={() => void executeAction("studio.view.fit")}
    >
      {share}%
    </button>
  ) : (
    // The zoom alone, as the frame writes it; the scene, its camera and how to zoom are in its title.
    <span className={styles.zoomCorner} data-over-picture="" data-testid="studio-picture-tag" title={title}>
      {share}%
    </span>
  );
}
