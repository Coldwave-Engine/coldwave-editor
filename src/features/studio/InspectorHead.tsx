/**
 * The head of the picked thing: what it is called, the group it is in and where it is
 * written, its look, and what can be done with it.
 */
import { memo } from "react";
import { executeAction } from "@/platform/actions";
import { useShallow } from "zustand/react/shallow";
import { showContextMenu, type MenuItem } from "@/ui";
import { useTx } from "@/platform/i18n";
import { Icon as KitIcon } from "@/ui/kit/Icon";
import { useThingChangedBy } from "./changedBy";
import { colorToHex } from "./model";
import { thingLabel } from "./groups";
import { FramePicture } from "./PartLook";
import { useSource } from "./source";
import { useStudio } from "./store";
import { useThingRows } from "./ThingsList";
import { writtenAt } from "./thingTree";
import { drawerOf } from "./drawers";
import { KINDS, kindOf } from "./kinds";
import { layerNameOf } from "./layerNames";
import { is3D } from "./space";
import { kindWord, useUi } from "./uiTree";
import look from "./PartLook.module.css";
import styles from "./Studio.module.css";
import { thingById } from "./thingIndex";

/**
 * What the head calls a thing: its name as its scene writes it, and the group the Scene shows
 * it in. One of a group goes by its own name ("note_1"), with the group's under it; one alone,
 * by its label.
 */
export function thingNamed(
  rows: ReturnType<typeof useThingRows>,
  entities: readonly { id: string; name: string | null }[],
  id: string,
): { name: string; group: string | null } {
  for (const row of rows) {
    if (row.kind === "thing" && row.id === id) return { name: row.label, group: null };
    if (row.kind === "group") {
      const member = row.members.find((m) => m.id === id);
      if (!member) continue;
      const own = entities.find((e) => e.id === id)?.name;
      return { name: own ?? `${row.label} ${member.label}`, group: row.label };
    }
  }
  return { name: thingLabel(rows, id) ?? id, group: null };
}

/**
 * Under the name: what the thing is of (its group; a node of the interface, in the engine's
 * word for it), then the file and line it is written at, which opens it. The engine says the
 * place (`world.entities`); from an engine that does not, the scene file is read for it. A
 * thing the engine lists with no file was made while the game ran, and says so.
 */
export function Whereabouts({ group }: { group: string | null }) {
  const source = useSource();
  const tx = useTx();
  const picked = useStudio((s) => thingById(s.entities, s.selection));
  const kind = useUi((s) => {
    const node = s.tree?.nodes.find((n) => n.entity === picked?.id);
    return node ? kindWord(node) : null;
  });
  const at = writtenAt(picked);
  const made = !at && !source && picked?.file === null;
  const of = kind ? `${kind} · ${tx("interface")}` : group;
  if (!of && !at && !source && !made) return null;
  const line = (words: string, open: () => void) => (
    <button
      type="button"
      className={styles.whereLine}
      data-testid="studio-thing-source"
      title={tx("Show in Code")}
      onClick={open}
    >
      {words}
    </button>
  );
  return (
    <span className={styles.where}>
      {of}
      {of && (at || source || made) && " · "}
      {at
        ? line(`${at.file}:${at.line}`, () => void executeAction("studio.why.open", at))
        : source
          ? line(`${source.name}:${source.line + 1}`, () => void executeAction("studio.thing.openSource"))
          : made && (
              <span
                data-testid="studio-thing-made"
                title={tx("No file writes it: a script made it, or a hand, as the game ran")}
              >
                {tx("made while the game ran")}
              </span>
            )}
    </span>
  );
}

/**
 * The docked Inspector's head, as the frame's: the thing's look (its picture, or its
 * rectangle's colour), its name, its group and where it is written, and what can be done with it.
 */
// Drawn again for what it shows (the thing's look, name, group, whose hand), not with each
// value of the thing the Inspector under it draws.
export const DockedHead = memo(function DockedHead({ selection }: { selection: string }) {
  const node = useUi((s) => s.tree?.nodes.some((n) => n.entity === selection) ?? false);
  const rows = useThingRows();
  const entities = useStudio((s) => s.entities);
  const tx = useTx();
  const shows = useStudio(
    useShallow((s): { picture: string } | { color: string } | { icon: "light" | "thing" | "ui" } => {
      const field = (part: string, name: string) =>
        s.values.find((c) => c.component === part)?.fields.find((f) => f.name === name)?.value;
      // A node of the interface is the interface's sign (rest frame 7).
      if (node) return { icon: "ui" };
      const image = field("Sprite", "image");
      if (image?.kind === "text" && image.value) return { picture: image.value };
      // A light is its sign; a model its colour, the engine giving no picture of one.
      if (s.values.some((c) => c.component === "Light")) return { icon: "light" };
      const color = field("Rect", "color") ?? field("Mesh", "tint");
      return color?.kind === "int" && color.value !== null ? { color: colorToHex(color.value) } : { icon: "thing" };
    }),
  );
  const named = thingNamed(rows, entities, selection);
  // The group word under the name, as the frame's head has it: the thing's group, else its kind
  // in Things ("Pictures · room1.toml:63"), the same word the tree files it under.
  const kind = useStudio((s) => {
    const of = kindOf(drawerOf(s.drawers[selection], is3D(s.components)), s.cameras.includes(selection));
    return KINDS.find((k) => k.kind === of)!.label;
  });
  // In a game that names its layers, the head says the layer the thing is drawn on, as the
  // frame's ("actors · room1.toml:30"); else its group, else its kind.
  const layer = useStudio((s) => layerNameOf(s.values, s.components));
  const by = useThingChangedBy();
  const who = by?.who ?? "";
  const items: MenuItem[] = [
    { kind: "action", action: "studio.view.frame" },
    { kind: "action", action: "studio.thing.openSource", label: tx("Show in Code") },
    { kind: "action", action: "studio.why.thing", label: tx("Why?") },
    { kind: "separator" },
    { kind: "action", action: "studio.thing.duplicate" },
    { kind: "action", action: "studio.thing.delete" },
  ];
  return (
    <header className={styles.head} title={selection}>
      <span
        className={styles.headLook}
        aria-hidden
        data-testid="studio-thing-look"
        data-look={"picture" in shows ? "picture" : "icon" in shows ? shows.icon : shows.color}
      >
        {"picture" in shows ? (
          <FramePicture size={26} testId="studio-thing-picture" />
        ) : "icon" in shows ? (
          <KitIcon name={shows.icon} className={look.headSign} />
        ) : (
          <span className={styles.headColor} style={{ background: shows.color }} />
        )}
      </span>
      <div className={styles.headWho}>
        <span className={styles.headName}>{named.name}</span>
        <Whereabouts group={layer ?? named.group ?? tx(kind)} />
      </div>
      {by && (
        // As the frame's head says it: the agent whose hand last changed a value of the thing.
        <span className={look.byHead} data-tone={by.tone} data-testid="studio-thing-changed-by">
          {tx`Changed by ${who}`}
        </span>
      )}
      <button
        type="button"
        className={styles.headMore}
        aria-label={tx("More")}
        aria-haspopup="menu"
        onClick={(e) => {
          const at = e.currentTarget.getBoundingClientRect();
          showContextMenu({ x: at.left, y: at.bottom + 4 }, items);
        }}
      >
        <KitIcon name="more" small />
      </button>
    </header>
  );
});
