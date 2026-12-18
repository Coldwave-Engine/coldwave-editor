/**
 * Two things the engine says of each thing, for the Things tree: what it is under (its
 * `Parent`, by name), so a thing sits under its parent's row, and where it is written (a file
 * of the game and a line), so its row opens that line in Code. A thing a script made is
 * written nowhere and says nothing.
 */
import { useCallback, type MouseEvent } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { showContextMenu } from "@/ui";
import type { Member, Row } from "./groups";
import { useStudio } from "./store";
import { thingById } from "./thingIndex";

interface Listed {
  id: string;
  name: string | null;
  parent?: string | null;
  file?: string | null;
  line?: number | null;
}

export interface Nested {
  /** The rows without the things that sit under another's row. */
  rows: Row[];
  /** The things under each thing, by the parent's id, in the engine's order. */
  under: ReadonlyMap<string, Member[]>;
}

/** The most things listed under one parent's row: every one of them is a row in the page. */
export const UNDER_MOST = 100;

/**
 * The rows with each thing that is under another taken out and listed under its parent. Only
 * under a parent that has a row of its own: a thing whose parent is one of a group of like
 * things (a row with a count) stays where it is, and so does one whose parent is not listed.
 */
export function nestByParent(rows: readonly Row[], things: readonly Listed[], most = UNDER_MOST): Nested {
  // Nothing is under another (most games of many things): the rows as they are, nothing indexed.
  if (!things.some((thing) => thing.parent)) return { rows: rows.slice(), under: new Map() };
  const singles = new Map<string, string>();
  for (const row of rows) if (row.kind === "thing") singles.set(row.id, row.label);
  const listed = new Set<string>(singles.keys());
  for (const row of rows) if (row.kind === "group") for (const member of row.members) listed.add(member.id);
  const byName = new Map<string, string>();
  for (const thing of things) if (thing.name !== null && !byName.has(thing.name)) byName.set(thing.name, thing.id);
  const parentOf = new Map<string, string>();
  for (const thing of things) {
    const parent = thing.parent ? byName.get(thing.parent) : undefined;
    if (parent !== undefined && parent !== thing.id && listed.has(thing.id)) parentOf.set(thing.id, parent);
  }
  // A parent of more things than a row can usefully open onto keeps none under it: they stay in
  // the rows they had, where like things are a group with a count whose rows are few in the page.
  const children = new Map<string, number>();
  for (const parent of parentOf.values()) children.set(parent, (children.get(parent) ?? 0) + 1);
  for (const [id, parent] of parentOf) if (children.get(parent)! > most) parentOf.delete(id);
  // A thing nests when its parent has a row: a row of its own, or one under its own parent.
  const nests = new Map<string, boolean>();
  const nesting = (id: string, seen: ReadonlySet<string>): boolean => {
    const known = nests.get(id);
    if (known !== undefined) return known;
    const parent = parentOf.get(id);
    // The parent first: things under each other in a ring are broken where the walk began.
    const can =
      parent !== undefined && !seen.has(parent) && (nesting(parent, new Set([...seen, parent])) || singles.has(parent));
    nests.set(id, can);
    return can;
  };
  const under = new Map<string, Member[]>();
  for (const thing of things) {
    if (!parentOf.has(thing.id) || !nesting(thing.id, new Set([thing.id]))) continue;
    const parent = parentOf.get(thing.id)!;
    const label = singles.get(thing.id) ?? thing.name ?? thing.id;
    const of = under.get(parent);
    if (of) of.push({ id: thing.id, label });
    else under.set(parent, [{ id: thing.id, label }]);
  }
  const taken = (id: string) => nests.get(id) === true;
  const left = rows.flatMap((row): Row[] => {
    if (row.kind === "thing") return taken(row.id) ? [] : [row];
    const members = row.members.filter((member) => !taken(member.id));
    return members.length === 0 ? [] : members.length === row.members.length ? [row] : [{ ...row, members }];
  });
  return { rows: left, under };
}

/** Where a thing is written, as the engine says: `scene.toml:12`. Null for one a script made. */
export function writtenAt(thing: Listed | undefined): { file: string; line: number } | null {
  return thing?.file && typeof thing.line === "number" && thing.line > 0
    ? { file: thing.file, line: thing.line }
    : null;
}

/**
 * What a thing's row takes to go to where the thing is written: its title says the place, a
 * double press opens it in Code, and so does the row's menu (the pointer's other button, or
 * the keyboard's menu key). Nothing for a thing that is written nowhere.
 */
export function useWrittenRow(): (id: string) => {
  title?: string;
  onDoubleClick?: () => void;
  onContextMenu?: (e: MouseEvent) => void;
} {
  const tx = useTx();
  const things = useStudio((s) => s.entities);
  return useCallback(
    (id: string) => {
      // Looked up by id, never searched for: a list of many things draws its rows in view each time.
      const at = writtenAt(thingById(things, id));
      if (!at) return {};
      const where = `${at.file}:${at.line}`;
      return {
        title: tx`Written at ${where}`,
        onDoubleClick: () => void executeAction("studio.why.open", at),
        onContextMenu: (e) => {
          e.preventDefault();
          showContextMenu({ x: e.clientX, y: e.clientY }, [
            { kind: "action", action: "studio.why.open", arg: at, label: tx`Show ${where} in Code` },
          ]);
        },
      };
    },
    [things, tx],
  );
}
