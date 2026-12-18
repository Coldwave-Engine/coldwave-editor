/**
 * The game's interface in the Things tree (rest frame 7): one group under the scene with every
 * node the engine laid out, each under the node it is in. A row says the node's name, then what
 * it is in the frame's words ("Button", "Text") and how it stands (off, hidden, locked); the one
 * with the focus says so first. Pressing a row picks the node's thing; the mark at a row's end,
 * shown while the row is pointed at or holds the keyboard, gives the node the game's focus.
 */
import { useEffect, useState } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import type { UiTree } from "./door";
import { KindGroup } from "./KindTree";
import { useSurface } from "./surface";
import { useWrittenRow } from "./thingTree";
import { arranged, hasFocus, kindWord, mayFocus, nodeName, nodeStates } from "./uiTree";
import own from "./InterfaceTree.module.css";
import styles from "./Surface.module.css";

/** The key under which the interface's group is open in the tree. */
export const INTERFACE_KEY = "kind:interface";

/** A level of the tree is 14 to the right of the one above; the interface's nodes start two under the scene. */
const indent = (depth: number) => 8 + (2 + depth) * 14;

export function InterfaceTree({ tree, selection }: { tree: UiTree; selection: string | null }) {
  const tx = useTx();
  const written = useWrittenRow();
  const open = useSurface((s) => s.expanded.has(INTERFACE_KEY));
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const rows = arranged(tree.nodes, shut);
  // A node picked (here, in the picture, by a search) opens the interface so its row is in sight.
  const pickedHere = selection !== null && tree.nodes.some((node) => node.entity === selection);
  useEffect(() => {
    if (pickedHere && !useSurface.getState().expanded.has(INTERFACE_KEY)) {
      void executeAction("studio.things.expand", INTERFACE_KEY);
    }
  }, [pickedHere, selection]);
  const stateWord = { hidden: tx("hidden"), off: tx("off"), locked: tx("locked") };
  return (
    <KindGroup
      head={{ id: "interface", label: tx("interface"), mark: "ui", count: tree.nodes.length }}
      open={open}
      onToggle={() => void executeAction("studio.things.expand", INTERFACE_KEY)}
    >
      {rows.map(({ node, depth, holds }) => {
        const name = nodeName(node);
        const focused = hasFocus(tree, node);
        const folded = shut.has(node.entity);
        const says = [
          focused ? tx("focus") : null,
          kindWord(node),
          ...nodeStates(node).map((state) => stateWord[state]),
        ].filter(Boolean);
        return (
          <div
            key={node.entity}
            role="option"
            aria-selected={node.entity === selection}
            data-node={name}
            data-focus={focused || undefined}
            data-hidden={!node.shown || undefined}
            className={clsx(styles.thing, own.node, node.entity === selection && styles.thingPicked)}
            style={{ paddingLeft: indent(depth) }}
          >
            {holds ? (
              <button
                type="button"
                className={own.fold}
                aria-expanded={!folded}
                aria-label={folded ? tx`Show what is in ${name}` : tx`Fold ${name}`}
                onClick={() =>
                  setShut((was) => {
                    const next = new Set(was);
                    if (!next.delete(node.entity)) next.add(node.entity);
                    return next;
                  })
                }
              >
                <Icon name={folded ? "cr" : "cd"} small className={styles.chevron} />
              </button>
            ) : (
              <span className={styles.chevronSpace} />
            )}
            <button
              type="button"
              className={own.pick}
              data-thing={node.entity}
              onClick={() => void executeAction("studio.selectEntity", node.entity)}
              {...written(node.entity)}
            >
              <Icon name={node.text !== null && node.kind === "box" ? "text" : "ui"} small className={styles.rowIcon} />
              <span className={own.name}>{name}</span>
              <span className={own.says}>{says.join(" · ")}</span>
            </button>
            {mayFocus(node) && !focused && (
              <button
                type="button"
                className={own.focus}
                aria-label={tx`Give ${name} the focus`}
                title={tx`Give ${name} the focus`}
                onClick={() => void executeAction("studio.ui.focus", { entity: node.entity })}
              >
                <Icon name="focus" small />
              </button>
            )}
          </div>
        );
      })}
    </KindGroup>
  );
}
