/**
 * The picture's eye, as the frame draws it: one float at the picture's top right with the eye
 * last. Shut, only the eye shows; pressed, the switches of what the picture shows stand before
 * it, each an action of the registry with its name on hover. Escape, or a press anywhere
 * else, puts them away again.
 */
import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useEye, useMapsRead, useTileCell } from "./switches";
import { useBlind } from "./PictureCars";
import { is3D } from "./space";
import { useStudio } from "./store";
import { useUi } from "./uiTree";
import { ToolButton } from "./PictureTools";
import styles from "./Eye.module.css";

export function Eye() {
  const tx = useTx();
  const grid = useEye((s) => s.grid);
  const cell = useTileCell();
  useMapsRead();
  const bodies = useEye((s) => s.bodies);
  // A 3D game drawn by an engine whose picture carries no camera: nothing can be placed on it.
  const blind = useBlind();
  const snap = useEye((s) => s.snap);
  const camera = useEye((s) => s.camera);
  // The frame outlines a 2D camera's rectangle of the world; a 3D game's camera has none.
  const solid = useStudio((s) => is3D(s.components));
  // The interface's boxes: there to show only in a game that has an interface.
  const ui = useUi((s) => s.shown);
  const nodes = useUi((s) => s.tree?.nodes.length ?? null);
  const uiLacks = useUi((s) => s.lacks);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", away, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", away, true);
    };
  }, [open]);
  const title = tx("What the picture shows: grid, bodies and zones, the camera's frame, snap");
  return (
    <div
      ref={box}
      className={clsx(kit.float, styles.eye)}
      role="toolbar"
      aria-label={tx("What the picture shows")}
      data-open={open || undefined}
      data-over-picture=""
    >
      {open && (
        <>
          <button
            type="button"
            className={kit.ib}
            aria-label={tx("Grid")}
            title={cell ? tx("Grid") : tx("Grid: this game has no tiles")}
            aria-pressed={grid && cell !== null}
            disabled={!cell}
            data-action="studio.view.grid"
            onClick={() => void executeAction("studio.view.grid")}
          >
            <Icon name="grid" />
          </button>
          <ToolButton
            action="studio.view.bodies"
            icon="body"
            name="Bodies and zones"
            on={bodies && !blind}
            off={blind}
            why={
              blind
                ? tx("Bodies and zones: this engine's picture of a 3D game does not say where its camera looks")
                : undefined
            }
          />
          <button
            type="button"
            className={kit.ib}
            aria-label={tx("The interface")}
            title={
              nodes
                ? tx("The interface: each node's box, and the focus")
                : uiLacks
                  ? tx("The interface: this engine does not say how it is laid out")
                  : tx("The interface: this game has none")
            }
            aria-pressed={ui && !!nodes}
            disabled={!nodes}
            data-action="studio.view.interface"
            onClick={() => void executeAction("studio.view.interface")}
          >
            <Icon name="ui" />
          </button>
          <button
            type="button"
            className={kit.ib}
            aria-label={tx("The camera's frame")}
            title={
              solid
                ? tx("The camera's frame: a 3D game's picture is always its camera's own view")
                : tx("The camera's frame")
            }
            aria-pressed={camera && !solid}
            disabled={solid}
            data-action="studio.view.camera"
            onClick={() => void executeAction("studio.view.camera")}
          >
            <Icon name="cam" />
          </button>
          <button
            type="button"
            className={kit.ib}
            aria-label={tx("Snap to the tiles")}
            title={cell ? tx("Snap to the tiles") : tx("Snap to the tiles: this game has no tiles to snap to")}
            aria-pressed={snap && cell !== null}
            disabled={!cell}
            data-action="studio.view.snap"
            onClick={() => void executeAction("studio.view.snap")}
          >
            <Icon name="snap" />
          </button>
        </>
      )}
      <button
        type="button"
        className={clsx(kit.ib, styles.eyeOpen)}
        aria-label={tx("What the picture shows")}
        title={title}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <Icon name="eye" />
      </button>
    </div>
  );
}
