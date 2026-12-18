import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { T } from "@/ui";
import { arrangeRows, groupOf, pictureOf, rowsOf, thingLabel, type Row } from "./groups";
import { projectPath } from "./model";
import { sheet } from "./sheets";
import { useStudio } from "./store";
import { useSurface } from "./surface";
// A read for the rows in view, not a command of a person's: it is not an action.
import { seePlaces } from "./thingsRead";
import { Icon, type IconName } from "@/ui/kit/Icon";
import {
  byKind,
  KIND_GROUPS_FROM,
  kindKey,
  kindOf,
  markOf,
  openDrawnGroups,
  rowKind,
  type Kind,
  type KindRows,
} from "./kinds";
import { FindField } from "./FindField";
import { InterfaceTree } from "./InterfaceTree";
import { Chevron, KindGroup, type Hand } from "./KindTree";
import { nestByParent, useWrittenRow } from "./thingTree";
import { useDrawnTree, withoutNodes } from "./uiTree";
import styles from "./Surface.module.css";
import { listArrow } from "./listKeys";
import { pickFromList } from "./bringIntoView";
import { useListWindow } from "./listWindow";
import { thingById } from "./thingIndex";
import { placed } from "./placeNames";

/** The rows of the game's things, as the list and the header count them (made once, `rowsOf`). */
export function useThingRows(): Row[] {
  const entities = useStudio((s) => s.entities);
  const hints = useStudio((s) => s.hints);
  const images = useStudio((s) => s.images);
  const places = useStudio((s) => s.places);
  return rowsOf(entities, hints, images, places);
}

/** What a thing is called: its name in the scene, else what the list calls it. */
export function useThingName(): (id: string) => string {
  const rows = useThingRows();
  const entities = useStudio((s) => s.entities);
  return (id) => thingById(entities, id)?.name ?? thingLabel(rows, id) ?? id;
}

/** A line of the tree: a kind's head, a row (a thing, or a group of like things), a thing under a row. */
type Line =
  | { t: "kind"; key: string; group: KindRows }
  | { t: "row"; key: string; row: Row; deep: boolean; alone?: string }
  | { t: "child"; key: string; child: { id: string; label: string }; parent: string; pad: number };

/** Members shown at once in an open group; the rest scroll into view. */
const MEMBER_HEIGHT = 26;
/** Docked, a row is a row of a tree. */
const ROW_HEIGHT = 22;
const MEMBERS_SHOWN = 8;
/** How long rows stay in view before the engine is asked where their things stand. */
const PLACES_AFTER_MS = 120;
/** Docked, a level of the tree is this far to the right of the one above it. */
const LEVEL = 14;

/**
 * The game's things, short: a row for each named one, one row with a count for each kind
 * of the rest. `docked` is the same list in the Scene panel.
 */
export const ThingsList = memo(function ThingsList({
  docked = false,
  kinds = null,
  right,
  handOf,
}: {
  docked?: boolean;
  /** What draws each thing that is drawn, by id, for its kind in a docked row. */
  kinds?: { get(id: string): string | undefined } | null;
  /** What a docked row shows at its right for a thing, if anything. */
  right?: (id: string) => ReactNode;
  /** The agent whose hand is on a thing, if one is working on it. */
  handOf?: (id: string) => Hand | null;
}) {
  const cameras = useStudio((s) => s.cameras);
  const kindOfThing = useCallback((id: string): Kind => kindOf(kinds?.get(id), cameras.includes(id)), [kinds, cameras]);
  // Every docked row carries its kind's mark.
  const sign = useCallback((id: string): IconName => markOf(kindOfThing(id)), [kindOfThing]);
  const tx = useTx();
  const rows = useThingRows();
  const reading = useStudio((s) => s.reading);
  // Docked, the tree opens on the scene being worked in, with what is in it one level under it.
  const scene = useStudio((s) => s.scene);
  const sceneName = docked && scene ? scene.replace(/\.toml$/, "") : null;
  const selection = useStudio((s) => s.selection);
  const expanded = useSurface((s) => s.expanded);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  // Docked, the interface's nodes are listed as the engine lays them out, a group of their own
  // under the scene, and not once more among the things; a search still finds them by name.
  const ui = useDrawnTree();
  const interfaceShown = docked && !query.trim() && ui !== null && ui.nodes.length > 0;
  const listed = useMemo(() => (interfaceShown ? withoutNodes(rows, ui.nodes) : rows), [rows, interfaceShown, ui]);
  // Docked, a thing under another (its `Parent`, as the engine says) sits under that one's row.
  const entities = useStudio((s) => s.entities);
  const nested = useMemo(
    () => (docked && !query.trim() ? nestByParent(listed, entities) : { rows: listed, under: new Map() }),
    [docked, query, listed, entities],
  );
  const shown = useMemo(() => arrangeRows(nested.rows, query), [nested, query]);
  // Docked, a row goes to where its thing is written.
  const writtenRow = useWrittenRow();
  const written = docked ? writtenRow : undefined;
  // Docked, from twelve things on and while nothing is being found, the things are grouped by kind
  // under the scene; fewer are one list in the same order. Until the engine has said what draws
  // what, the list is as it was.
  const total = rows.reduce((sum, row) => sum + (row.kind === "thing" ? 1 : row.members.length), 0);
  const ordered = docked && kinds !== null && !query.trim();
  const kindGroups: KindRows[] | null = useMemo(
    () => (ordered ? byKind(openDrawnGroups([...shown.groups, ...shown.singles]), kindOfThing) : null),
    [ordered, shown, kindOfThing],
  );
  const grouped = kindGroups !== null && total >= KIND_GROUPS_FROM;
  // A thing picked in the picture opens its group and comes into view.
  useEffect(() => {
    if (!selection) return;
    const single = rows.some((row) => row.kind === "thing" && row.id === selection);
    const group = single ? null : groupOf(rows, selection);
    if (group && !useSurface.getState().expanded.has(group)) void executeAction("studio.things.expand", group);
    // Grouped by kind, the picked thing's kind opens too.
    const kind = grouped ? kindKey(kindOfThing(selection)) : null;
    if (kind && !useSurface.getState().expanded.has(kind)) void executeAction("studio.things.expand", kind);
    // Once the kind it opened is drawn, the picked row is brought into view.
    const frame = requestAnimationFrame(() =>
      listRef.current
        ?.querySelector<HTMLElement>(`[data-thing="${CSS.escape(selection)}"]`)
        ?.scrollIntoView?.({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
    // `rows` is left out on purpose: the list follows a new pick, not every spawn. A pick made
    // before the list was grouped by kind opens its kind once it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, grouped]);
  // One row of the tree: a thing, or a group of like things; `deep` is a level under a kind;
  // `alone` is the kind's name, for a nameless thing that is all of its kind.
  // The group of like things the picked thing is in, when it has no row of its own.
  const pickedGroup = useMemo(() => (selection ? groupOf(rows, selection) : null), [rows, selection]);
  const rowOf = (row: Row, deep: boolean, alone?: string) =>
    row.kind === "group" ? (
      <Group
        row={row}
        open={expanded.has(row.key)}
        // Only the group the picked thing is in is told of it: the others are not drawn again.
        selection={row.key === pickedGroup ? selection : null}
        height={docked ? ROW_HEIGHT : MEMBER_HEIGHT}
        docked={docked}
        deep={deep}
        mark={kindGroups ? markOf(rowKind(row, kindOfThing)) : null}
        sign={sign}
        right={right}
      />
    ) : (
      <ThingRow
        id={row.id}
        label={row.nameless && alone ? alone : row.label}
        picked={row.id === selection}
        docked={docked}
        deep={deep}
        mark={docked ? sign(row.id) : undefined}
        right={right}
        written={written}
      />
    );
  // The agent whose hand is on a thing of a kind, the first one found.
  const handIn = (group: KindRows): Hand | null => {
    if (!handOf) return null;
    for (const row of group.rows)
      for (const id of row.kind === "thing" ? [row.id] : row.members.map((m) => m.id)) {
        const hand = handOf(id);
        if (hand) return hand;
      }
    return null;
  };
  // The tree as lines, top to bottom: a kind's head, a row, a thing under a row. Only the lines
  // in view are drawn (listWindow.ts): a list of a hundred thousand costs what the forty in view cost.
  const lines = useMemo(() => {
    const all: Line[] = [];
    const under = (parent: string, pad: number) => {
      for (const child of nested.under.get(parent) ?? []) {
        all.push({ t: "child", key: `c:${child.id}`, child, parent, pad });
        under(child.id, pad + LEVEL);
      }
    };
    const row = (r: Row, deep: boolean, alone?: string) => {
      all.push({ t: "row", key: r.kind === "group" ? `g:${r.key}` : `t:${r.id}`, row: r, deep, alone });
      if (r.kind === "thing") under(r.id, (deep ? 36 : 22) + LEVEL);
    };
    if (grouped && kindGroups)
      for (const group of kindGroups) {
        // A kind of one thing is that thing's row.
        if (group.count === 1) row(group.rows[0]!, false, group.label);
        else {
          all.push({ t: "kind", key: `k:${group.kind}`, group });
          if (expanded.has(kindKey(group.kind))) for (const r of group.rows) row(r, true);
        }
      }
    else if (kindGroups)
      for (const group of kindGroups)
        for (const r of group.rows) row(r, false, group.count === 1 ? group.label : undefined);
    else for (const r of [...shown.groups, ...shown.singles]) row(r, false);
    return all;
  }, [grouped, kindGroups, shown, expanded, nested]);
  const keys = useMemo(() => lines.map((line) => line.key), [lines]);
  const at = useMemo(() => new Map(keys.map((key, i) => [key, i])), [keys]);
  const linesRef = useRef<HTMLDivElement>(null);
  const view = useListWindow(listRef, linesRef, keys, docked ? ROW_HEIGHT : MEMBER_HEIGHT);
  // The picked thing's line, or its group's, is scrolled into view once it is a line.
  const pickedLine = selection
    ? (at.get(`t:${selection}`) ?? at.get(`c:${selection}`) ?? at.get(`g:${pickedGroup ?? ""}`) ?? -1)
    : -1;
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (pickedLine < 0 || revealed.current === selection) return;
    revealed.current = selection;
    view.reveal(pickedLine);
  }, [pickedLine, selection, view]);
  const lineOf = (line: Line) =>
    line.t === "child" ? (
      <ThingRow
        id={line.child.id}
        label={line.child.label}
        picked={line.child.id === selection}
        docked
        under={line.parent}
        pad={line.pad}
        mark={sign(line.child.id)}
        right={right}
        written={written}
      />
    ) : line.t === "row" ? (
      rowOf(line.row, line.deep, line.alone && tx(line.alone))
    ) : (
      <KindGroup
        head={{ id: line.group.kind, label: tx(line.group.label), mark: line.group.mark, count: line.group.count }}
        open={expanded.has(kindKey(line.group.kind))}
        hand={handIn(line.group)}
        onToggle={() => void executeAction("studio.things.expand", kindKey(line.group.kind))}
      >
        {null}
      </KindGroup>
    );
  return (
    <div
      ref={listRef}
      className={docked ? styles.listDocked : styles.list}
      role="listbox"
      aria-label={docked ? tx("Things") : tx("In the game")}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // The arrows here move the list's selection, never the picked thing.
        if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest("input")) return;
        const pick = (id: string) => void pickFromList(id);
        if (!listArrow(e.key, e.currentTarget, pick, (o) => o.dataset.thing ?? null)) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {(shown.search || docked) && <FindField query={query} setQuery={setQuery} docked={docked} />}
      {sceneName && (
        <div className={clsx(styles.thing, styles.sceneRow)} data-scene={scene ?? undefined}>
          <span className={styles.chevronSpace} />
          <Icon name="scene" small className={styles.rowIcon} />
          <span className={styles.groupName}>{sceneName}</span>
        </div>
      )}
      <div ref={linesRef}>
        <div style={{ height: view.before }} />
        {lines.slice(view.first, view.last).map((line, i) => (
          <div key={line.key} data-line={view.first + i}>
            {lineOf(line)}
          </div>
        ))}
        <div style={{ height: view.after }} />
      </div>
      {interfaceShown && <InterfaceTree tree={ui} selection={selection} />}
      {query.trim() && shown.groups.length + shown.singles.length === 0 && (
        <p className={styles.listEmpty}>
          <T>Nothing by that name.</T>
        </p>
      )}
      {rows.length === 0 && !interfaceShown && (
        <p className={styles.listEmpty}>
          <T>{reading ? "Reading the game's things" : "Nothing is in the game yet."}</T>
        </p>
      )}
    </div>
  );
});

/** One thing's row: drawn again only when what it shows changes, never for another row's change. */
const ThingRow = memo(function ThingRow({
  id,
  label,
  picked,
  docked,
  deep = false,
  under,
  pad,
  mark,
  right,
  written,
}: {
  id: string;
  label: string;
  picked: boolean;
  docked: boolean;
  /** A level under a kind. */
  deep?: boolean;
  /** The thing it is under, for a thing under another, and how far in it is. */
  under?: string;
  pad?: number;
  mark?: IconName;
  right?: (id: string) => ReactNode;
  /** Where the thing is written: the row's title, its double press and menu. */
  written?: (id: string) => object;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={picked}
      data-thing={id}
      data-under={under}
      className={clsx(styles.thing, deep && styles.inKind, picked && styles.thingPicked)}
      style={pad === undefined ? undefined : { paddingLeft: pad }}
      onClick={() => void pickFromList(id)}
      {...written?.(id)}
    >
      {docked && <span className={styles.chevronSpace} />}
      {mark && <Icon name={mark} small className={styles.rowIcon} />}
      <span className={styles.groupName}>{label}</span>
      {docked && right && <span className={styles.rowRight}>{right(id)}</span>}
    </button>
  );
});

/** A group of like things: its head, and its members in a box of their own when it is open. */
const Group = memo(function Group({
  row,
  open,
  selection,
  height,
  docked,
  deep = false,
  mark = null,
  sign,
  right,
}: {
  row: Extract<Row, { kind: "group" }>;
  open: boolean;
  selection: string | null;
  /** How tall a member's row is. */
  height: number;
  docked: boolean;
  /** A level under a kind. */
  deep?: boolean;
  /** The mark of its kind, when the tree is in kinds. */
  mark?: IconName | null;
  sign: (id: string) => IconName;
  right?: (id: string) => ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const picked = selection ? row.members.findIndex((m) => m.id === selection) : -1;
  // Only the members in view are in the page: a group of hundreds costs what eight cost.
  const first = useWindowStart(boxRef, row.members.length, open, picked, height);
  const shown = row.members.slice(first, first + MEMBERS_SHOWN + 2);
  // Where the rows in view stand is asked once they have stayed in view a moment: a group
  // scrolled through asks about the rows it stops at, never about all its things.
  const inView = open ? shown.map((member) => member.id).join() : "";
  useEffect(() => {
    if (!inView) return;
    const timer = setTimeout(() => void seePlaces(inView.split(",")), PLACES_AFTER_MS);
    return () => clearTimeout(timer);
  }, [inView]);
  return (
    <>
      <button
        type="button"
        role="option"
        aria-selected={false}
        aria-expanded={open}
        data-group={row.key}
        className={clsx(styles.thing, deep && styles.inKind)}
        onClick={() => void executeAction("studio.things.expand", row.key)}
      >
        {docked && <Chevron open={open} />}
        {mark ? (
          <Icon name={mark} small className={styles.rowIcon} />
        ) : row.picture ? (
          <Cut picture={row.picture} />
        ) : (
          docked && <Icon name="group" small className={styles.rowIcon} />
        )}
        <span className={styles.groupName}>{row.label}</span>
        <span className={styles.count}>{row.members.length}</span>
      </button>
      {open && (
        <div
          ref={boxRef}
          className={styles.members}
          style={{ maxHeight: MEMBERS_SHOWN * height }}
          data-members={row.key}
        >
          <div style={{ height: row.members.length * height, position: "relative" }}>
            {shown.map((member, i) => (
              <button
                key={member.id}
                type="button"
                role="option"
                aria-selected={member.id === selection}
                data-thing={member.id}
                className={clsx(styles.member, deep && styles.inKind, member.id === selection && styles.thingPicked)}
                style={{ top: (first + i) * height, height }}
                onClick={() => void pickFromList(member.id)}
              >
                {docked && <span className={styles.chevronSpace} />}
                {docked && <Icon name={sign(member.id)} small className={styles.rowIcon} />}
                <span className={styles.groupName}>{member.label}</span>
                {docked && right && <span className={styles.rowRight}>{right(member.id)}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
});

/** The first member to draw, from how far the group is scrolled; a pick scrolls to its member. */
function useWindowStart(
  box: RefObject<HTMLDivElement | null>,
  total: number,
  open: boolean,
  picked: number,
  height: number,
): number {
  const [first, setFirst] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el || !open) return;
    const read = () => setFirst(Math.max(0, Math.floor(el.scrollTop / height) - 1));
    el.addEventListener("scroll", read, { passive: true });
    return () => el.removeEventListener("scroll", read);
  }, [box, open, height]);
  useEffect(() => {
    const el = box.current;
    if (!el || !open || picked < 0) return;
    const top = picked * height;
    // The scroll event this causes moves the window.
    if (top < el.scrollTop || top + height > el.scrollTop + el.clientHeight) {
      el.scrollTo({ top: Math.max(0, top - 2 * height) });
    }
  }, [box, open, picked, height]);
  return Math.min(first, Math.max(0, total - 1));
}

const CUT_SIZE = 18;

/** What the things of a group look like: their sprite, as the game cuts it from its sheet. */
function Cut({ picture }: { picture: string }) {
  const project = useStudio((s) => s.project);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const { path, cut } = pictureOf(picture);
    const file = project ? projectPath(project, path) : null;
    if (!file) return;
    let current = true;
    void sheet(file).then((image) => {
      const canvas = ref.current;
      const pen = canvas?.getContext("2d");
      if (!current || !image || !canvas || !pen) return;
      const [x, y, w, h] = cut ?? [0, 0, image.naturalWidth, image.naturalHeight];
      const scale = Math.min(canvas.width / w, canvas.height / h);
      pen.imageSmoothingEnabled = false;
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(
        image,
        x,
        y,
        w,
        h,
        (canvas.width - w * scale) / 2,
        (canvas.height - h * scale) / 2,
        w * scale,
        h * scale,
      );
      canvas.dataset.drawn = "true";
    });
    return () => {
      current = false;
    };
  }, [picture, project]);
  return (
    <canvas
      ref={ref}
      className={styles.cut}
      width={CUT_SIZE * 2}
      height={CUT_SIZE * 2}
      aria-hidden="true"
      data-cut={picture}
    />
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ ThingsList });
