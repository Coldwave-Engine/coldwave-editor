/**
 * The actions of the game's interface: a node given the game's focus, and the switch of the
 * picture's eye that outlines every node's box. Each says what the engine answered on the
 * dock's line, as rest frame 7 does.
 */
import { tx } from "@/platform/i18n";
import type { StudioAction } from "./actions";
import { RUNNING_CONTEXT } from "./actions";
import { happened } from "./saying";
import { giveFocus, refreshUi, showInterface, useUi } from "./uiTree";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

export function uiActions(): StudioAction[] {
  return [
    {
      id: "studio.ui.focus",
      title: "Give a node of the interface the focus",
      description:
        "Gives a node of the game's interface the focus in the running game, at once and with no step, as a script's ui.focus does. The engine answers where the focus is now: a node that cannot have it (hidden, off, a box, shut out by a modal node) is not given it, and the dock's line says so. Argument: the node's name or id, or { entity }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const entity = typeof arg === "string" ? arg : record(arg)?.entity;
        if (typeof entity !== "string") return;
        const node = useUi.getState().tree?.nodes.find((n) => n.entity === entity || n.name === entity);
        const name = node?.name ?? entity;
        const key = `ui.focus:${name}:${Date.now()}`;
        const said = await giveFocus(entity);
        if (said.refused !== undefined) {
          happened({ key, what: <span role="alert">{said.refused}</span> });
          return;
        }
        const focus = said.focus;
        happened({
          key,
          what:
            focus === name || focus === node?.entity ? (
              <>
                <b>ui.focus</b> {name}
              </>
            ) : (
              <>
                <b>{name}</b>{" "}
                {focus === null
                  ? tx("cannot take the focus now: no node has it")
                  : tx`cannot take the focus now: it is on ${focus}`}
              </>
            ),
        });
      },
    },
    {
      id: "studio.view.interface",
      title: "The interface",
      sentence: "Show or hide the boxes of the game's interface",
      description:
        "Outlines over the picture every node of the game's interface as the engine laid it out, the one with the focus in full and the others dashed, names the one with the focus and the modal one, and says in one line who has the focus; or takes them away. A game with no interface has nothing to outline.",
      category: "Game",
      when: RUNNING_CONTEXT,
      keywords: ["ui", "ui.tree", "focus", "menu"],
      toggled: () => useUi.getState().shown,
      run: async () => {
        const on = !useUi.getState().shown;
        showInterface(on);
        if (!on) return;
        await refreshUi();
        const tree = useUi.getState().tree;
        if (!tree) return;
        const count = tree.nodes.length;
        const last = tree.step;
        const focus = tree.focus;
        happened({
          key: `ui.tree:${last}:${count}:${focus}`,
          what: (
            <>
              <b>ui.tree</b> {tx`at step ${last}`} · {count === 1 ? tx("1 node") : tx`${count} nodes`} ·{" "}
              {focus === null ? tx("no node has the focus") : tx`the focus on ${focus}`}
            </>
          ),
          // Rest frame 7 keeps the counts beside it.
          counts: true,
        });
      },
    },
  ];
}
