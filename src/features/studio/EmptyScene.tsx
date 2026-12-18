/**
 * A scene with nothing in it, as the frame draws it: the game's frame is there and already
 * plays, with the tiles' grid over it and the three ways to put the first thing in (a thing,
 * a painted map, a file brought in), the conversation being the fourth. The inspector is the
 * scene's: its frame, the colour behind it, its camera and its scripts.
 */
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { T } from "@/ui";
import { colorToHex } from "./model";
import { Icon } from "./Icon";
import { useStudio } from "./store";
import kit from "@/ui/kit/Kit.module.css";
import look from "./Empty.module.css";
import studioCss from "./Studio.module.css";

/**
 * Whether the open scene has nothing in it: the game runs, paused, and lists no thing. A game
 * whose things were asked for and have not come is not empty yet.
 */
export function useEmptyScene(): boolean {
  return useStudio((s) => s.phase === "ready" && !s.playing && !s.reading && s.entities.length === 0);
}

/** Over the picture of an empty scene: the grid of 16 units, and the three ways in. */
export function EmptyScene() {
  const tx = useTx();
  const picture = useStudio((s) => s.picture);
  if (!picture) return null;
  const across = Math.floor(picture.width / 16);
  const down = Math.floor(picture.height / 16);
  return (
    <div className={look.over} data-over-picture="" data-testid="studio-empty">
      <svg
        className={look.grid}
        viewBox={`0 0 ${picture.width} ${picture.height}`}
        preserveAspectRatio="none"
        aria-hidden
      >
        <path
          d={[
            ...Array.from({ length: across - 1 }, (_, i) => `M${(i + 1) * 16} 0V${picture.height}`),
            ...Array.from({ length: down - 1 }, (_, i) => `M0 ${picture.height - (i + 1) * 16}H${picture.width}`),
          ].join("")}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* A press here is the button's, not a pick in the picture under it. */}
      <div
        className={look.first}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <span>
          <T>Nothing is in this scene yet.</T>
        </span>
        <div className={clsx(kit.float, look.ways)} role="toolbar" aria-label={tx("Put the first thing in")}>
          <button
            type="button"
            className={clsx(kit.btn, kit.quiet)}
            onClick={(e) => {
              const at = e.currentTarget.getBoundingClientRect();
              void executeAction("studio.thing.add", { menu: { x: at.left, y: at.bottom + 4 } });
            }}
          >
            <Icon name="plus" small />
            <T>A thing</T>
          </button>
          <button
            type="button"
            className={clsx(kit.btn, kit.quiet)}
            onClick={() => void executeAction("studio.tiles.new")}
          >
            <Icon name="brush" small />
            <T>Paint tiles</T>
          </button>
          <button
            type="button"
            className={clsx(kit.btn, kit.quiet)}
            onClick={() => void executeAction("studio.assets.bringIn")}
          >
            <Icon name="image" small />
            <T>Bring a file in</T>
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * A game not yet described has no scripts: one list, the same each time it is asked for. A new
 * list on each reading would be a new answer to the store every time, and the card would draw
 * itself again without end.
 */
const NO_SCRIPTS: readonly string[] = [];

/** The inspector of an empty scene: what the frame is, what is behind it, its camera and scripts. */
export function SceneCard() {
  const tx = useTx();
  const scene = useStudio((s) => s.scene);
  const picture = useStudio((s) => s.picture);
  const background = useStudio((s) => s.info?.background ?? null);
  const scripts = useStudio((s) => s.info?.scripts ?? NO_SCRIPTS);
  const name = scene?.replace(/^.*\//, "").replace(/\.toml$/, "") ?? "";
  const hex = background === null ? null : colorToHex(background);
  return (
    <div className={studioCss.inspector} data-testid="studio-scene-card">
      <header className={studioCss.head}>
        <span className={clsx(studioCss.headLook, look.sceneLook)} aria-hidden>
          <Icon name="scene" />
        </span>
        <div className={studioCss.headWho}>
          <span className={studioCss.headName}>{name}</span>
          <span className={studioCss.where}>
            {scene} · {tx("0 things")}
          </span>
        </div>
      </header>
      <section className={studioCss.part} aria-label={tx("Picture")}>
        <div className={studioCss.partHead}>
          <span className={studioCss.partFold}>
            <Icon name="cd" small className={studioCss.partChevron} />
            {tx("Picture")}
          </span>
        </div>
        <div className={studioCss.partBody}>
          {picture && (
            <div className={studioCss.kv}>
              <span className={studioCss.kvName}>{tx("Frame")}</span>
              <span className={studioCss.kvValue}>
                <span className={look.box}>
                  <i>W</i>
                  {picture.width}
                </span>
                <span className={look.box}>
                  <i>H</i>
                  {picture.height}
                </span>
              </span>
            </div>
          )}
          {hex && (
            <div className={studioCss.kv}>
              <span className={studioCss.kvName}>{tx("Behind")}</span>
              <span className={studioCss.kvValue}>
                <span className={look.swatch} style={{ background: hex }} />
                <span className={look.box}>
                  <i>#</i>
                  {hex.slice(1)}
                </span>
              </span>
            </div>
          )}
        </div>
      </section>
      <section className={studioCss.part} aria-label={tx("Camera")}>
        <div className={studioCss.partHead}>
          <span className={studioCss.partFold}>
            <Icon name="cr" small className={studioCss.partChevron} />
            {tx("Camera")}
          </span>
          <span className={studioCss.partSum}>{tx("none: the whole frame")}</span>
        </div>
      </section>
      <section className={studioCss.part} aria-label={tx("Scripts")}>
        <div className={studioCss.partHead}>
          <span className={studioCss.partFold}>
            <Icon name="cr" small className={studioCss.partChevron} />
            {tx("Scripts")}
          </span>
          <span className={studioCss.partSum}>{scripts.length ? scripts.join(", ") : tx("none")}</span>
        </div>
      </section>
    </div>
  );
}
