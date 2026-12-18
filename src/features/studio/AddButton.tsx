/**
 * The + at the right of the left column's head, as the frame draws it: its title follows the
 * tab. On Things it opens the + menu under it: what goes in the scene (a thing, as Add a Thing
 * offers them), then what goes in the game (a scene, a script); on Assets it brings a file in.
 * On Party it brings in an agent. On Layers it is drawn off: a layer is the number a thing is drawn on, not something the
 * engine keeps by itself, so there is no layer to add; its title says so.
 */
import { openHome } from "@/features/agents/store";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { ReactNode } from "react";
import { create } from "zustand";
import { showContextMenu } from "@/ui";
import { useContextMenuStore } from "@/ui/Menu";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { kitIcon } from "./kitIcons";
import { thingItems } from "./newThing";
import dockLine from "./DockLine.module.css";
import styles from "./Surface.module.css";

/** The scene the + menu is open on ("" in a game with none on screen); null while it is shut. */
const useAddOpen = create<{ on: string | null }>(() => ({ on: null }));
useContextMenuStore.subscribe((s) => {
  if (!s.menu && useAddOpen.getState().on !== null) useAddOpen.setState({ on: null });
});

/** While the + menu is open the dock says where + adds, as the frame's does. */
export function useAddSay(): { what: ReactNode; kind: string; rest?: ReactNode } | null {
  const tx = useTx();
  const on = useAddOpen((s) => s.on);
  if (on === null) return null;
  return {
    what: null,
    kind: "",
    rest: (
      <span className={styles.engineLine} data-testid="studio-add-say">
        <b className={dockLine.mark}>+</b> {on ? tx`adds to ${on}, or to the game` : tx("adds to the game")}
      </span>
    ),
  };
}

export function AddButton({
  view,
  ready,
  scene,
}: {
  view: "party" | "things" | "layers" | "assets";
  ready: boolean;
  /** The scene being worked in, which the menu's first part is headed by. */
  scene: string | null;
}) {
  const tx = useTx();
  const name =
    view === "party"
      ? tx("Bring in an agent")
      : view === "things"
        ? tx("Add a thing")
        : view === "assets"
          ? tx("Bring a file in")
          : tx("Add a layer");
  const off = view === "layers" || (view === "things" && !ready);
  const title = view === "layers" ? tx("Add a layer: a layer comes with the thing drawn on it") : name;
  return (
    <button
      type="button"
      className={kit.ib}
      aria-label={name}
      title={title}
      disabled={off}
      data-testid="studio-add"
      onClick={(e) => {
        if (view === "assets") {
          void executeAction("studio.assets.bringIn");
          return;
        }
        if (view === "party") {
          openHome();
          return;
        }
        // The + menu opens 2 under the button (the menu's own offset), its edge 3 left of the button's, as the frame hangs it: a new thing's choices
        // first, as Add a Thing offers them; then the game's own files. Each row is an action.
        const box = e.currentTarget.getBoundingClientRect();
        const here = (scene ?? "").replace(/\.toml$/, "");
        const owner = e.currentTarget;
        void thingItems().then((things) => {
          showContextMenu(
            { x: box.left - 3, y: box.bottom },
            [
              ...(here ? [{ kind: "header" as const, label: tx`In ${here}` }] : []),
              ...things,
              { kind: "separator" },
              { kind: "header", label: tx("In the game") },
              { kind: "action", action: "studio.scene.new", label: tx("New scene…"), icon: kitIcon("scene") },
              { kind: "action", action: "studio.script.new", label: tx("New script…"), icon: kitIcon("script") },
            ],
            { owner },
          );
          useAddOpen.setState({ on: here });
        });
      }}
    >
      <Icon name="plus" small />
    </button>
  );
}
