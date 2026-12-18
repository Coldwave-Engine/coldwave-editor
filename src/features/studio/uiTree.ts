/**
 * The game's interface as the engine lays it out (`ui.tree` through the door): every node's
 * box, what it is, what it says and which has the focus. Read while a game is up, at most a
 * few times a second as it steps. The Things tree lists it as a tree, the picture outlines its
 * boxes, and a node is given the game's focus through the door (`ui.focus`): the engine's
 * answer says where the focus is, which is not a node that cannot have it.
 */
import { create } from "zustand";
import { keepsSame, sameData } from "./settled";
import { call, commands } from "@/platform/ipc";
import { engineLacks, focusUi, readUiTree, type UiNode, type UiTree } from "./door";
import type { Row } from "./groups";
import { errorText } from "./model";
import { useStudio } from "./store";

interface UiState {
  of: string | null;
  /** Null: not read yet, or an engine that does not answer `ui.tree`. */
  tree: UiTree | null;
  /** The engine has no such command: it is from before the interface could be read. */
  lacks: boolean;
  /** The size the interface is laid out in: the game's frame, as the project file sizes it. */
  frame: { width: number; height: number } | null;
  /** Every node's box outlined over the picture, a switch of the picture's eye. */
  shown: boolean;
}

const empty: UiState = { of: null, tree: null, lacks: false, frame: null, shown: false };

// Read again each second while the game plays: an answer that is the same data is the tree
// held, so the Things list that shows it is not drawn again for it (settled.ts).
export const useUi = create<UiState>()(keepsSame(() => empty));

/** The tree last drawn by the Things list: kept while only the step it was read at moved. */
let drawnTree: UiTree | null = null;

/**
 * The interface's tree as the Things list draws it. Read again each second while the game plays,
 * each answer carries the step it was read at, so the held tree was replaced each second and the
 * list drawn again with nothing new to show (round ten: ThingsList 4 parts a second of play).
 */
export function useDrawnTree(): UiTree | null {
  return useUi((s) => {
    const now = s.tree;
    if (now !== drawnTree && !(now && drawnTree && sameData({ ...drawnTree, step: now.step }, now))) drawnTree = now;
    return drawnTree;
  });
}

/** What a node is called: its scene name, else its id. */
export const nodeName = (node: Pick<UiNode, "entity" | "name">): string => node.name ?? node.entity;

/** The parts that make a node a control, by the engine's word for its kind. */
export const CONTROLS: Record<string, string> = {
  button: "Button",
  slider: "Slider",
  toggle: "Toggle",
  choice: "Choice",
  bar: "Bar",
};

/**
 * What a node is, as the frame names it: the part that makes it a control ("Button"), else
 * "Text" for a box with words, else "Node". Part names, as every part is named.
 */
export function kindWord(node: Pick<UiNode, "kind" | "text">): string {
  return CONTROLS[node.kind] ?? (node.text !== null ? "Text" : "Node");
}

/** Whether the node has the interface's focus: the engine names it by its name, or its id when it has none. */
export function hasFocus(tree: Pick<UiTree, "focus">, node: Pick<UiNode, "entity" | "name">): boolean {
  return tree.focus !== null && tree.focus === nodeName(node);
}

/** Whether the node is the modal one that shuts the others out. */
export function isModal(tree: Pick<UiTree, "modal">, node: Pick<UiNode, "entity" | "name">): boolean {
  return tree.modal !== null && tree.modal === nodeName(node);
}

/**
 * Whether it is worth asking the engine to give this node the focus: a box is nothing a person
 * uses, and a hidden one or one that is off cannot have it. The engine has the last word.
 */
export function mayFocus(node: Pick<UiNode, "kind" | "shown" | "off">): boolean {
  return node.kind !== "box" && node.shown && !node.off;
}

/** How a node stands, in the engine's three flags: hidden, off, locked. */
export function nodeStates(node: Pick<UiNode, "shown" | "off" | "locked">): ("hidden" | "off" | "locked")[] {
  return [!node.shown && ("hidden" as const), node.off && ("off" as const), node.locked && ("locked" as const)].filter(
    (state): state is "hidden" | "off" | "locked" => state !== false,
  );
}

export interface UiRow {
  node: UiNode;
  /** 0 for a node the frame holds, one more for each node it is in. */
  depth: number;
  /** Whether other nodes are in it. */
  holds: boolean;
}

/**
 * The nodes as a tree reads: each node, then the nodes in it, in the engine's order. A node
 * whose parent is not listed stands at the top; `shut` nodes keep theirs out of the list.
 */
export function arranged(nodes: readonly UiNode[], shut: ReadonlySet<string> = new Set()): UiRow[] {
  const ids = new Set(nodes.map((node) => node.entity));
  const under = new Map<string | null, UiNode[]>();
  for (const node of nodes) {
    const parent = node.parent !== null && ids.has(node.parent) && node.parent !== node.entity ? node.parent : null;
    under.set(parent, [...(under.get(parent) ?? []), node]);
  }
  const out: UiRow[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const node of under.get(parent) ?? []) {
      if (seen.has(node.entity)) continue;
      seen.add(node.entity);
      const holds = (under.get(node.entity)?.length ?? 0) > 0;
      out.push({ node, depth, holds });
      if (!shut.has(node.entity)) walk(node.entity, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** The rows of the Things tree without the interface's nodes, which the tree lists as the interface. */
export function withoutNodes(rows: readonly Row[], nodes: readonly UiNode[]): Row[] {
  if (!nodes.length) return [...rows];
  const ids = new Set(nodes.map((node) => node.entity));
  return rows.flatMap((row): Row[] => {
    if (row.kind === "thing") return ids.has(row.id) ? [] : [row];
    const members = row.members.filter((member) => !ids.has(member.id));
    return members.length === 0 ? [] : members.length === row.members.length ? [row] : [{ ...row, members }];
  });
}

/**
 * A node's box on the picture, in pixels from the top-left of `on` (where the player's frame
 * lies on the picture): the engine gives the box's middle and size in the frame's units, y up.
 */
export function boxOn(
  node: Pick<UiNode, "x" | "y" | "w" | "h">,
  frame: { width: number; height: number },
  on: { left: number; top: number; width: number; height: number },
): { x: number; y: number; w: number; h: number } {
  const sx = on.width / frame.width;
  const sy = on.height / frame.height;
  return {
    x: on.left + (node.x - node.w / 2) * sx,
    y: on.top + (frame.height - (node.y + node.h / 2)) * sy,
    w: node.w * sx,
    h: node.h * sy,
  };
}

let asked = 0;

/** Reads the interface again. An answer without nodes is an engine that does not say. */
export async function refreshUi(): Promise<void> {
  const { project, phase } = useStudio.getState();
  const mine = ++asked;
  if (!project || phase !== "ready") return useUi.setState((s) => ({ ...empty, shown: s.shown }));
  let tree: UiTree | null = null;
  let lacks = false;
  try {
    const said = await readUiTree();
    if (Array.isArray(said?.nodes)) tree = said;
  } catch (e) {
    lacks = engineLacks(e);
  }
  let frame = useUi.getState().of === project ? useUi.getState().frame : null;
  if (tree?.nodes.length && !frame) {
    const size = await call(commands.engineWindowSize()).catch(() => null);
    if (size && size.width > 0 && size.height > 0) frame = { width: size.width, height: size.height };
  }
  if (mine !== asked || useStudio.getState().project !== project) return;
  useUi.setState({ of: project, tree, lacks, frame });
}

/**
 * Asks the engine to give a node the focus. Answers where the focus is now, or the engine's
 * refusal (no living thing by that name) in its words.
 */
export async function giveFocus(
  entity: string,
): Promise<{ focus: string | null; refused?: undefined } | { refused: string }> {
  try {
    const said = await focusUi(entity);
    useUi.setState((s) => (s.tree ? { tree: { ...s.tree, focus: said.focus ?? null } } : s));
    void refreshUi();
    return { focus: said.focus ?? null };
  } catch (e) {
    return { refused: errorText(e) };
  }
}

/** Shows every node's box over the picture, or takes them away. */
export function showInterface(on: boolean): void {
  useUi.setState({ shown: on });
}

/** The interface is read again at most this often while the game steps. */
export const UI_READ_MS = 400;

export function installUi(): () => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        last = Date.now();
        void refreshUi();
      },
      Math.max(0, last + UI_READ_MS - Date.now()),
    );
  };
  const off = useStudio.subscribe((s, was) => {
    if (s.phase !== was.phase || s.project !== was.project || s.reloads !== was.reloads) {
      last = 0;
      soon();
    } else if (s.step !== was.step || s.info !== was.info) soon();
  });
  soon();
  return () => {
    off();
    clearTimeout(timer);
    asked++;
  };
}
