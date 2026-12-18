/**
 * The things of the game by the layer they are drawn on, the front layer first, as the
 * engine says where each is drawn (`frame.in` over the whole picture): a thing that draws
 * nothing is on no layer. Read again whenever the paused game shows another moment.
 */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { T } from "@/ui";
import { drawnIn, type DrawnBox } from "./boxes";
import { Icon, kindIcon } from "@/ui/kit/Icon";
import { usePaint } from "./paint";
import { useStudio } from "./store";
import { listing } from "./thingsRead";
import { useThingName } from "./ThingsList";
import { FindField } from "./FindField";
import { WindowedRows } from "./WindowedRows";
import styles from "./Surface.module.css";

/**
 * How long a paused picture stands before the engine is asked what is drawn where in it: as
 * long as the answer last took, between these two. A small game's answer takes a millisecond
 * and is asked at once; a city's takes seconds of the engine's time, and is asked of a
 * picture that has stood as long.
 */
export const DRAWN_AFTER_MS = 150;
const DRAWN_AFTER_MOST_MS = 2000;

/** What is drawn in the whole picture, read once for every window that shows it. */
const useWhole = create<{ drawn: DrawnBox[] | null }>(() => ({ drawn: null }));
let readers = 0;
let unfollow: (() => void) | null = null;

/**
 * Follows the game for as long as a window reads what is drawn: one question a picture,
 * whoever asks. The engine's answer is as long as what the picture shows and costs it as much
 * as the world is large (5 MB and over two seconds in a city of 87,000 things), and four
 * windows each asked it for themselves. It is asked once the picture has stood a while, so a
 * game stepped again and again, or played at once, does not wait behind the answer for a
 * picture already gone.
 */
function follow(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  let cost = 0;
  let of: readonly unknown[] = [];
  // A window just shown (Layers, the measure) wants it now: the first is asked as soon as it can be.
  let first = true;
  const read = () => {
    const { picture, step, playing, entities } = useStudio.getState();
    const now = [picture, step, playing, entities];
    if (now.every((value, i) => value === of[i])) return;
    of = now;
    clearTimeout(timer);
    const mine = ++asked;
    if (!picture || playing) return;
    const ask = () => {
      // The list of things first: the engine answers one command at a time, and a game just
      // opened shows its things before what is drawn where is known.
      if (listing()) {
        timer = setTimeout(ask, DRAWN_AFTER_MS);
        return;
      }
      const began = performance.now();
      drawnIn(picture)
        .then((all) => mine === asked && useWhole.setState({ drawn: all }))
        .catch(() => mine === asked && useWhole.setState({ drawn: null }))
        .finally(() => (cost = performance.now() - began));
    };
    timer = setTimeout(ask, first ? 0 : Math.min(DRAWN_AFTER_MOST_MS, Math.max(DRAWN_AFTER_MS, cost)));
    first = false;
  };
  read();
  const off = useStudio.subscribe(read);
  return () => {
    off();
    clearTimeout(timer);
    asked++;
  };
}

/**
 * Every thing drawn in the whole picture as the game stands, in front first; null until read,
 * and while `on` is false: a window that shows it only at times reads it only then, and the
 * engine is asked only while some window reads it.
 */
export function useDrawn(on = true): DrawnBox[] | null {
  useEffect(() => {
    if (!on) return;
    if (readers++ === 0) unfollow = follow();
    return () => {
      if (--readers > 0) return;
      unfollow?.();
      unfollow = null;
      useWhole.setState({ drawn: null });
    };
  }, [on]);
  const drawn = useWhole((s) => s.drawn);
  return on ? drawn : null;
}

/** The layers, the front one first, each with its things in the order they are drawn. */
export function byLayer(drawn: readonly DrawnBox[]): { layer: number; things: DrawnBox[] }[] {
  const layers = new Map<number, DrawnBox[]>();
  for (const box of drawn) {
    const layer = box.layer ?? 0;
    const things = layers.get(layer);
    if (things) things.push(box);
    else layers.set(layer, [box]);
  }
  return [...layers].sort(([a], [b]) => b - a).map(([layer, things]) => ({ layer, things }));
}

/** A docked row's height, as the tree's style sheet sets it. */
const ROW_HEIGHT = 22;
/** A layer of up to this many things lists them all; a longer one in a box of its own that scrolls. */
const ROWS_PLAIN = 100;
const ROWS_SHOWN = 16;

export function LayersList({ drawn }: { drawn: readonly DrawnBox[] | null }) {
  const tx = useTx();
  const selection = useStudio((s) => s.selection);
  const painted = usePaint((s) => s.entity);
  const name = useThingName();
  // Find keeps the things whose name has its words, as in Things; a layer with none is left out.
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const kept = (box: DrawnBox) => !words || name(box.id).toLowerCase().includes(words);
  const row = (box: DrawnBox) => (
    <button
      key={box.id}
      type="button"
      role="option"
      aria-selected={box.id === selection}
      data-thing={box.id}
      className={`${styles.thing} ${styles.layerMember} ${box.id === selection ? styles.thingPicked : ""}`}
      // While painting, another map is painted instead, with the same tool.
      onClick={() =>
        void (painted && box.kind === "Tilemap"
          ? executeAction("studio.tiles.layer", box.id)
          : executeAction("studio.selectEntity", box.id))
      }
    >
      <Icon name={kindIcon(box.kind)} small className={styles.rowIcon} />
      <span className={styles.groupName}>{name(box.id)}</span>
      {box.id === painted && (
        <span className={styles.painting}>
          <T>painting</T>
        </span>
      )}
    </button>
  );
  return (
    <div className={styles.listDocked} role="listbox" aria-label={tx("Layers")}>
      <FindField query={query} setQuery={setQuery} />
      {drawn?.length === 0 && (
        <p className={styles.listEmpty}>
          <T>Nothing is drawn.</T>
        </p>
      )}
      {drawn &&
        byLayer(drawn.filter(kept)).map(({ layer, things }) => (
          <div key={layer} role="group" aria-label={tx`Layer ${layer}`}>
            <div className={styles.thing} data-layer={layer}>
              <Icon name="layers" small className={styles.rowIcon} />
              <span className={styles.groupName}>{tx`Layer ${layer}`}</span>
              <span className={styles.count}>{things.length}</span>
            </div>
            {things.length <= ROWS_PLAIN ? (
              things.map(row)
            ) : (
              <WindowedRows
                items={things}
                rowHeight={ROW_HEIGHT}
                most={ROWS_SHOWN}
                picked={things.findIndex((box) => box.id === selection)}
                name={`layer:${layer}`}
              >
                {row}
              </WindowedRows>
            )}
          </div>
        ))}
    </div>
  );
}
