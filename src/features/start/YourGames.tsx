/**
 * Your games, under the game in front: the ones opened here first (their cards scrub the
 * session they were left in), then the games found on this computer that were not (scan.ts),
 * each with its picture when it has one, its name, its folder and when it last changed. The
 * head says what was found and where, looks again on request and opens any other folder.
 * Two rows show until all are asked for.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { gamePicture } from "@/platform/gamePictures";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { tildify, useStart } from "./model";
import { Picture } from "./Picture";
import { iconOf, useFound, type FoundGame } from "./scan";
import { leftWhen, shortWhen } from "./when";
import styles from "./Landing.module.css";

/** Whether the person asked for every game; kept while the app runs. */
const useShowAll = create<{ all: boolean }>(() => ({ all: false }));

/** The narrowest a card is; the row fits as many as stand whole. */
const CARD = 156;
const GAP = 16;
/** Rows shown until all are asked for. */
const ROWS = 2;

/** How many cards stand in a row `width` wide. */
export function perRow(width: number): number {
  return Math.max(1, Math.floor((width + GAP) / (CARD + GAP)));
}

export function YourGames({
  recent,
  paths,
  error,
  onLook,
  rows,
  lines = ROWS,
}: {
  /** The cards of the games opened here, newest first. */
  recent: ReactNode[];
  /** Their folders: a game found there is not shown twice. */
  paths: readonly string[];
  /** What could not be done, said in the head. */
  error: string | null;
  /** Looks for games again. */
  onLook: () => void;
  /** Cards shown until all are asked for, when not two rows (a list at the side: one a row). */
  rows?: number;
  /** Rows of cards shown until all are asked for (two when not said). */
  lines?: number;
}) {
  const tx = useTx();
  const home = useStart((s) => s.home);
  const gone = useStart((s) => s.gone);
  const { games: listed, looking, places } = useFound();
  const all = useShowAll((s) => s.all);
  const shown = new Set(paths);
  const more = listed.filter((g) => !shown.has(g.path));
  const count = recent.length + more.length;
  const section = useRef<HTMLElement>(null);
  const [row, setRow] = useState(5);
  useLayoutEffect(() => {
    const element = section.current;
    if (!element || typeof ResizeObserver !== "function") return;
    const read = () => setRow(perRow(element.clientWidth));
    read();
    const watcher = new ResizeObserver(read);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  const room = rows ?? row * lines;
  const cut = !all && count > room;
  const where = (
    places.length ? places.map((p) => tildify(p, home)) : ["~/Documents/Coldwave", "~/Documents", "~/Desktop"]
  ).join(", ");
  const [opened, found] = [recent.length, more.length];
  const said =
    looking && !count
      ? tx("Looking for games on this computer…")
      : [opened ? tx`${opened} opened here` : null, found ? tx`${found} found on this computer` : null]
          .filter(Boolean)
          .join(" · ");
  const left =
    gone.length === 0
      ? null
      : gone.length === 1
        ? tx`${gone[0]} is gone from its folder`
        : tx`${gone.length} games are gone from their folders`;
  const cards = [...recent, ...more.map((game) => <FoundCard key={game.path} game={game} />)];
  return (
    <section ref={section} className={styles.yours} data-part="yours" aria-labelledby="start-yours-title">
      <div className={styles.shelfHead} data-part="shelfHead">
        <b id="start-yours-title">{tx("Your games")}</b>
        {/* What could not be done says so here, in one line, and the landing stays as it is. */}
        {error ? (
          <span className={kit.q} role="alert">
            {error}
          </span>
        ) : (
          said && (
            <span className={`${kit.mn} ${styles.shelfCount}`} data-testid="start-found" aria-live="polite">
              {said}
            </span>
          )
        )}
        <span className={kit.grow} />
        {left && (
          <span className={kit.q} data-testid="start-gone" title={gone.join("\n")}>
            {left}
          </span>
        )}
        <button
          type="button"
          className={styles.headLink}
          disabled={looking}
          title={tx`Looks in ${where} for project files, on this computer only`}
          onClick={onLook}
          data-testid="start-look"
        >
          <Icon name="reset" small />
          {looking ? tx("Looking…") : tx("Look again")}
        </button>
        <button type="button" className={styles.headLink} onClick={() => void executeAction("file.openProject")}>
          <Icon name="folder" small />
          {tx("Open a folder…")}
        </button>
      </div>
      {count ? (
        <>
          <div className={styles.shelf} data-part="shelf" role="listbox" aria-label={tx("Your games")}>
            {cut ? cards.slice(0, room) : cards}
          </div>
          {count > room && (
            <button
              type="button"
              className={styles.showAll}
              aria-expanded={all}
              data-testid="start-shelf-more"
              onClick={() => useShowAll.setState({ all: !all })}
            >
              {all ? tx("Show fewer") : tx`Show all ${count}`}
            </button>
          )}
        </>
      ) : (
        <div className={styles.none} data-part="none" role="listbox" aria-label={tx("Your games")}>
          {looking
            ? tx`Looking in ${where}…`
            : tx`No games found in ${where}. Any folder with a project file opens too:`}
          {!looking && (
            <button type="button" className={styles.link} onClick={() => void executeAction("file.openProject")}>
              {tx("Open a folder…")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** The picture a found game has: the one the editor kept of it, else the icon its project names. */
function useFoundPicture(game: FoundGame): string | null {
  // Read again whenever a first picture is kept.
  useStart((s) => s.pictures);
  const kept = gamePicture(game.path);
  const [icon, setIcon] = useState<string | null>(null);
  useEffect(() => {
    if (kept || !game.icon) return;
    let live = true;
    void iconOf(game.icon).then((url) => live && setIcon(url));
    return () => {
      live = false;
    };
  }, [kept, game.icon]);
  return kept ?? icon;
}

/** A game found on this computer, never opened here: its picture, its name, its folder, when it changed. */
function FoundCard({ game }: { game: FoundGame }) {
  const tx = useTx();
  const home = useStart((s) => s.home);
  const picture = useFoundPicture(game);
  const folder = tildify(game.path, home);
  const changed = game.changedAtMs ? leftWhen(game.changedAtMs) : null;
  return (
    <div
      className={styles.card}
      data-part="card"
      role="option"
      aria-selected={false}
      aria-label={game.name}
      tabIndex={0}
      data-found=""
      title={[folder, changed ? tx`changed ${changed}` : null].filter(Boolean).join("\n")}
      onClick={() => void executeAction("start.openRecent", { path: game.path, name: game.name })}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        void executeAction("start.openRecent", { path: game.path, name: game.name });
      }}
    >
      <div
        className={styles.cardPic}
        data-part="cardPic"
        data-game-picture={game.path}
        data-icon={!!picture && !gamePicture(game.path)}
      >
        <Picture url={picture}>
          <i className={styles.initial}>{game.name.slice(0, 1).toUpperCase()}</i>
        </Picture>
      </div>
      <div className={styles.l1} data-part="l1">
        <b>{game.name}</b>
        {game.changedAtMs ? <span>{shortWhen(game.changedAtMs)}</span> : null}
      </div>
      <div className={`${styles.l2} ${kit.mn} ${styles.cardFolder}`}>{folder}</div>
    </div>
  );
}
