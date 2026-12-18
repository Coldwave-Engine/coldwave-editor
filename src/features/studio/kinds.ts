/**
 * The game's things by kind, as the frame's tree has them: what draws each thing (the engine's
 * answer for the picture: a picture, a tile map, a text, a shape, a solid of a 3D world), a
 * camera, or nothing at all.
 * Under the scene, one group a kind in a fixed order, its count the things in it; a kind of one
 * thing is just that thing's row, and a kind of none is not shown. A small game (under twelve
 * things) is one list in the same order.
 */
import type { IconName } from "@/ui/kit/Icon";
import type { Row } from "./groups";

export type Kind = "Sprite" | "Tilemap" | "Text" | "Rect" | "Solid" | "Camera" | "Unseen";

/** The kinds in the tree's order, each with its words and the kit's mark for it. */
export const KINDS: readonly { kind: Kind; label: string; mark: IconName }[] = [
  { kind: "Sprite", label: "Pictures", mark: "image" },
  { kind: "Tilemap", label: "Tile maps", mark: "tiles" },
  { kind: "Text", label: "Texts", mark: "text" },
  { kind: "Rect", label: "Shapes", mark: "rect" },
  { kind: "Solid", label: "Solids", mark: "body" },
  { kind: "Camera", label: "Cameras", mark: "cam" },
  { kind: "Unseen", label: "Unseen", mark: "zone" },
];

/** From this many things on, the tree groups them by kind. */
export const KIND_GROUPS_FROM = 12;

/** A thing's kind: what the engine says draws it, else a camera (the engine lists them), else unseen. */
export function kindOf(drawn: string | undefined, camera: boolean): Kind {
  if (drawn === "Sprite" || drawn === "Tilemap" || drawn === "Text") return drawn;
  // A thing of a 3D world that the engine says is in the picture, by its collider or its mesh.
  if (drawn === "Collider" || drawn === "Mesh") return "Solid";
  // Anything else that is drawn is a shape of the frame's kinds (a rectangle, an interface's box).
  if (drawn) return "Rect";
  return camera ? "Camera" : "Unseen";
}

/** The most things of such a group that are rows of their own: every one is a row in the page. */
export const OPENED_MOST = 100;

/**
 * The rows as the tree by kind lists them: a group that only says how its things are drawn
 * ("Rectangles", "Other things") says what its kind already says, so its things are rows of
 * their own, nameless ones marked so. A group of more than a hundred stays a group with its
 * count: its rows are the few in view, where ninety thousand rectangles were as many rows.
 */
export function openDrawnGroups(rows: readonly Row[], most = OPENED_MOST): Row[] {
  return rows.flatMap((row): Row[] =>
    row.kind === "group" && row.key.startsWith("drawn:") && row.members.length <= most
      ? row.members.map((m) => ({ kind: "thing", id: m.id, label: m.label, nameless: true }))
      : [row],
  );
}

/** The kit's mark for a kind. */
export function markOf(kind: Kind): IconName {
  return KINDS.find((k) => k.kind === kind)!.mark;
}

export interface KindRows {
  kind: Kind;
  label: string;
  mark: IconName;
  rows: Row[];
  /** The things in it: a row is one thing, a group of like things its members. */
  count: number;
}

/** A row's kind: a thing's own, or a group's by its first member (like things are one kind). */
export function rowKind(row: Row, kindOfThing: (id: string) => Kind): Kind {
  return kindOfThing(row.kind === "thing" ? row.id : row.members[0]!.id);
}

/** The rows by kind, in the tree's order; a kind with no thing is left out. */
export function byKind(rows: readonly Row[], kindOfThing: (id: string) => Kind): KindRows[] {
  // One pass: each row's kind asked once, not once for each kind.
  const of = new Map<Kind, KindRows>(
    KINDS.map(({ kind, label, mark }) => [kind, { kind, label, mark, rows: [], count: 0 }]),
  );
  for (const row of rows) {
    const group = of.get(rowKind(row, kindOfThing))!;
    group.rows.push(row);
    group.count += row.kind === "thing" ? 1 : row.members.length;
  }
  return [...of.values()].filter((group) => group.count > 0);
}

/** The key under which a kind's group is open. */
export const kindKey = (kind: Kind) => `kind:${kind}`;
