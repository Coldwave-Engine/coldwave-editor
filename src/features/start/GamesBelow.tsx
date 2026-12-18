/**
 * What the start screen says of a folder opened that is not a game itself: on the dock's line,
 * that the game inside was opened; over the screen, the games inside to choose from, or, with
 * none, what to do: make one there, or choose another folder. Never a dead end.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { Icon } from "@/ui/kit/Icon";
import { Said } from "@/ui/kit/Said";
import { forgetBelow, gameName, openWithin, useBelow, type BrokenProject } from "./below";
import { tildify, useStart } from "./model";
import { byFolder, folded, type GameWithin } from "./within";
import trust from "./Trust.module.css";
import styles from "./GamesBelow.module.css";

/** The line, or nothing when no game inside was opened. */
export function GamesBelow() {
  const note = useBelow((s) => s.note);
  if (!note) return null;
  return (
    <span className={kit.q} role="status" data-testid="start-below">
      {note}
    </span>
  );
}

/** The question over the screen: which game inside, or what to do with a folder that holds none. */
export function GamesWithin() {
  const tx = useTx();
  const { choice, none } = useBelow();
  const home = useStart((s) => s.home);
  const dialog = useRef<HTMLDivElement>(null);
  const open = !!(choice || none);
  useEffect(() => {
    if (!open) return;
    dialog.current?.focus();
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      forgetBelow();
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [open]);
  if (!choice && !none) return null;
  // Said as the screen says a folder, from home as it is now (it may have come after the folder was asked about).
  const folder = tildify(choice?.root ?? none!.root, home);
  const broken = none?.broken ?? null;
  const title = choice
    ? tx`Which game in ${folder}?`
    : broken
      ? tx`The game in ${folder} could not be read`
      : tx`There is no game in ${folder}`;
  return createPortal(
    <div className={trust.layer}>
      <div className={trust.scrim} onClick={forgetBelow} />
      <div
        ref={dialog}
        className={`${trust.dialog} ${styles.dialog}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-testid="start-within"
      >
        <div className={trust.head}>
          <b>{title}</b>
          <span className={kit.grow} />
          <button
            type="button"
            className={kit.ib}
            title={tx("Close: opens nothing  Esc")}
            aria-label={tx("Close: opens nothing")}
            onClick={forgetBelow}
          >
            <Icon name="x" />
          </button>
        </div>
        {choice ? (
          <>
            <p>{tx("It holds no project file itself; these are in its folders. Choose the game to open.")}</p>
            <ChoiceList root={choice.root} games={choice.games} chosen={choice.chosen} />
          </>
        ) : broken ? (
          <BrokenFile broken={broken} />
        ) : (
          <>
            <p>
              {tx(
                "Neither the folder nor its folders three levels down hold a project file. Make a game here from a finished one, or choose another folder.",
              )}
            </p>
            <div className={styles.go}>
              <button
                type="button"
                className={`${kit.btn} ${kit.forward}`}
                onClick={() => {
                  const root = none!.root;
                  forgetBelow();
                  void executeAction("start.makeHere", root);
                }}
              >
                {tx("Make a game here")}
              </button>
              <button
                type="button"
                className={kit.btn}
                onClick={() => {
                  forgetBelow();
                  void executeAction("file.openProject");
                }}
              >
                {tx("Choose another folder…")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A project file that is not valid TOML: what is wrong in plain words, with its line, and the file to open and mend. */
function BrokenFile({ broken }: { broken: BrokenProject }) {
  const tx = useTx();
  return (
    <>
      <p data-testid="start-broken">
        <Said
          plain={tx`${broken.file} is there, but line ${broken.line} is not written the way the engine reads it. Nothing else was opened or changed.`}
          said={`${broken.file}:${broken.line}: ${broken.message}`}
        />
      </p>
      <div className={styles.go}>
        <button
          type="button"
          className={`${kit.btn} ${kit.forward}`}
          onClick={() => {
            forgetBelow();
            void executeAction("file.openPaths", [broken.path]);
          }}
        >
          {tx`Open ${broken.file}`}
        </button>
        <button
          type="button"
          className={kit.btn}
          onClick={() => {
            forgetBelow();
            void executeAction("file.openProject");
          }}
        >
          {tx("Choose another folder…")}
        </button>
      </div>
    </>
  );
}

/** More than this many games inside, and a field filters them by their path. */
const FILTERED = 8;

/**
 * The games inside, by the folder each is in: the games first, and what a folder holds besides
 * (its tests, benches, labs, tries) folded under "N more" until asked for; with many, a field
 * that filters by path. The first offered is the one to open.
 */
function ChoiceList({
  root,
  games,
  chosen,
}: {
  root: string;
  games: GameWithin[];
  chosen: { folder: string; file: string } | null;
}) {
  const tx = useTx();
  const [find, setFind] = useState("");
  const [opened, setOpened] = useState<string[]>([]);
  const wanted = find.trim().toLowerCase();
  const shown = wanted ? games.filter((g) => gameName(g).toLowerCase().includes(wanted)) : games;
  const first = shown[0];
  const row = (game: GameWithin) => {
    const before = chosen?.folder === game.folder && chosen.file === game.file;
    const says = [
      game.space === "3d" ? "3D" : "2D",
      game.scenes === 1 ? tx("1 scene") : tx`${game.scenes} scenes`,
      game.csharp ? "C#" : null,
      game.records ? tx("records a run") : null,
      before ? tx("opened last time") : null,
    ].filter(Boolean);
    return (
      <button
        key={`${game.folder}\n${game.file}`}
        type="button"
        role="option"
        aria-selected={game === first}
        className={styles.game}
        data-game={gameName(game)}
        onClick={() => openWithin(root, game)}
      >
        <b className={kit.mn}>{gameName(game)}</b>
        <span>{says.join(" · ")}</span>
      </button>
    );
  };
  return (
    <>
      {games.length > FILTERED && (
        <input
          className={styles.find}
          value={find}
          placeholder={tx("Filter by path")}
          aria-label={tx("Filter the games by path")}
          spellCheck={false}
          onChange={(e) => setFind(e.target.value)}
        />
      )}
      <div role="listbox" aria-label={tx("Games in the folder")} className={styles.games}>
        {byFolder(shown).map(({ under, games: inside }) => {
          const main = wanted ? inside : inside.filter((g) => !folded(g));
          const rest = wanted ? [] : inside.filter((g) => folded(g));
          const open = opened.includes(under);
          const count = rest.length;
          return (
            <div key={under} role="group" aria-label={under || tx("this folder")} className={styles.group}>
              <span className={styles.groupHead}>{under ? `${under}/` : tx("this folder")}</span>
              {main.map(row)}
              {count > 0 && (
                <button
                  type="button"
                  className={styles.more}
                  aria-expanded={open}
                  onClick={() => setOpened(open ? opened.filter((u) => u !== under) : [...opened, under])}
                >
                  {open
                    ? tx("Fold the tests, benches and labs")
                    : count === 1
                      ? tx("1 more: a test, bench or lab")
                      : tx`${count} more: tests, benches and labs`}
                </button>
              )}
              {open && rest.map(row)}
            </div>
          );
        })}
      </div>
    </>
  );
}
