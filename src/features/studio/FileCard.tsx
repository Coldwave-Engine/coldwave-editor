/**
 * The card about a file of the game, over a dimmed window like the name card: renamed (the new
 * name, and under it what the engine would do before it does it: each name it would write
 * over, by file and line, as it was and as it would be, and each place it would leave with
 * why), looked up (every place that names it, each going to its line), removed (where it is
 * still named first; the engine removes it only when nothing but the project file's lists
 * names it). What the engine refuses is said in its own words, and an engine too old to be
 * asked is said to be. ↵ renames, Esc goes back.
 */
import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineProjectRef, EngineProjectRefs, EngineProjectRenamed } from "@/platform/ipc";
import { shortcutLabel } from "@/platform/keymap";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import own from "./FileCard.module.css";
import {
  closeFileCard,
  namedHow,
  projectFileName,
  refusalWords,
  renameWould,
  useFileCard,
  whereNamed,
  type FileAsk,
} from "./gameFile";
import styles from "./NameCard.module.css";

const WIDTH = 480;
/** A name is asked about once the typing has rested this long. */
const ASKS_AFTER_MS = 200;

export function FileCardHost() {
  const ask = useFileCard((s) => s.ask);
  return ask ? <FileCard key={`${ask.mode}:${ask.file}`} ask={ask} /> : null;
}

/** An answer of the engine's being waited for, come, or refused in words. */
type Asked<T> = { said: T } | { refused: string } | null;

function useRefs(file: string, given?: EngineProjectRef[]): Asked<EngineProjectRefs> {
  const [refs, setRefs] = useState<Asked<EngineProjectRefs>>(
    given ? { said: { file, refs: given, read: "text" } } : null,
  );
  useEffect(() => {
    if (given) return;
    let mine = true;
    whereNamed(file).then(
      (said) => mine && setRefs({ said }),
      (e) => mine && setRefs({ refused: refusalWords(e) }),
    );
    return () => {
      mine = false;
    };
  }, [file, given]);
  return refs;
}

function FileCard({ ask }: { ask: FileAsk }) {
  const tx = useTx();
  const title =
    ask.mode === "rename"
      ? tx`Rename ${ask.file}`
      : ask.mode === "named"
        ? tx`Where ${ask.file} is named`
        : tx`Remove ${ask.file} from the game`;
  return (
    <>
      <div className={styles.scrim} onClick={closeFileCard} />
      <div
        className={clsx(styles.card, own.wide)}
        role="dialog"
        aria-label={title}
        data-testid="studio-file-card"
        // Esc is heard wherever the card's focus is: on the card itself until a field or a button takes it.
        tabIndex={-1}
        ref={(card) => {
          if (card && !card.contains(document.activeElement)) card.focus();
        }}
        style={{ left: (window.innerWidth - WIDTH) / 2, top: Math.round(window.innerHeight / 5) }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          closeFileCard();
        }}
      >
        <div className={styles.head}>
          <b>{title}</b>
          <button
            type="button"
            className={kit.ib}
            aria-label={tx("Close")}
            title={tx("Close  Esc")}
            onClick={closeFileCard}
          >
            <Icon name="x" small />
          </button>
        </div>
        {ask.mode === "rename" ? (
          <Rename file={ask.file} />
        ) : ask.mode === "named" ? (
          <Named file={ask.file} given={ask.refs} />
        ) : (
          <Remove file={ask.file} />
        )}
      </div>
    </>
  );
}

/** The places that name a file, each a row that goes to its line. */
function Places({ refs, label }: { refs: readonly EngineProjectRef[]; label: string }) {
  const tx = useTx();
  return (
    <ul className={own.rows} aria-label={label}>
      {refs.map((ref) => (
        <li key={`${ref.path}:${ref.line}:${ref.column}`}>
          <button
            type="button"
            className={own.row}
            title={tx`Go to ${ref.path}, line ${ref.line}`}
            onClick={() => void executeAction("studio.file.goToName", ref)}
          >
            <span className={own.place}>
              {ref.path}:{ref.line}
            </span>
            <span className={own.text}>{ref.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A file's places as the engine lists them: first the ones that name it, then, under their own
 * line, a script's calls whose name is made as the script runs. The engine lists those for
 * every file they could load and never guesses: they may load this one, and are not uses of it.
 */
function Named2({ refs }: { refs: readonly EngineProjectRef[] }) {
  const tx = useTx();
  const { certain, maybe } = namedHow(refs, null);
  return (
    <>
      {certain.length > 0 && <Places refs={certain} label={tx("Places that name it")} />}
      {maybe.length > 0 && (
        <>
          <p className={own.maybe} data-testid="studio-file-maybe">
            {tx("May be loaded by a name made as the script runs")}
          </p>
          <Places refs={maybe} label={tx("Lines that may load it")} />
        </>
      )}
    </>
  );
}

function Foot({ note, children }: { note?: ReactNode; children: ReactNode }) {
  const tx = useTx();
  return (
    <div className={styles.foot}>
      <span className={styles.back}>{note}</span>
      <button type="button" className={clsx(kit.btn, kit.quiet)} onClick={closeFileCard}>
        {tx("Cancel")}
      </button>
      {children}
    </div>
  );
}

function Rename({ file }: { file: string }) {
  const tx = useTx();
  const refused = useFileCard((s) => s.refused);
  const busy = useFileCard((s) => s.busy);
  const [to, setTo] = useState(file);
  // What the engine said of a name, kept with the name it was said of: another name waits for its own answer.
  const [answer, setAnswer] = useState<{ of: string; asked: Asked<EngineProjectRenamed> } | null>(null);
  const name = to.trim();
  const same = name === "" || name === file;
  const would = !same && answer?.of === name ? answer.asked : null;
  useEffect(() => {
    if (same) return;
    let mine = true;
    const soon = setTimeout(() => {
      renameWould(file, name).then(
        (said) => mine && setAnswer({ of: name, asked: { said } }),
        (e) => mine && setAnswer({ of: name, asked: { refused: refusalWords(e) } }),
      );
    }, ASKS_AFTER_MS);
    return () => {
      mine = false;
      clearTimeout(soon);
    };
  }, [file, name, same]);
  const said = would && "said" in would ? would.said : null;
  const rewrote = said?.rewrote ?? [];
  const left = said?.left ?? [];
  const no = refused ?? (would && "refused" in would ? would.refused : null);
  const rename = () => {
    if (!said || busy) return;
    void executeAction("studio.file.renameTo", { from: file, to: name, force: left.length > 0 });
  };
  return (
    <>
      <label className={styles.field}>
        <span>{tx("Name")}</span>
        <input
          className={styles.name}
          // The card is opened to type a name: the name without its folder and ending is marked, ready to be typed over.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          onFocus={(e) => {
            const start = file.lastIndexOf("/") + 1;
            const end = file.lastIndexOf(".");
            e.currentTarget.setSelectionRange(start, end > start ? end : file.length);
          }}
          spellCheck={false}
          aria-label={tx("Name")}
          value={to}
          disabled={busy}
          onChange={(e) => {
            setTo(e.currentTarget.value);
            if (refused) useFileCard.setState({ refused: null });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") rename();
          }}
        />
      </label>
      {rewrote.length > 0 && (
        <>
          <p className={own.sub}>
            {rewrote.length === 1
              ? tx("Writes the new name in 1 place")
              : tx`Writes the new name in ${rewrote.length} places`}
          </p>
          <ul className={own.rows} aria-label={tx("Names written over")}>
            {rewrote.map((one) => (
              <li key={`${one.file}:${one.line}:${one.was}`} className={own.row}>
                <span className={own.place}>
                  {one.file}:{one.line}
                </span>
                <span className={own.text}>
                  <span className={own.was}>{one.was}</span>
                  <span className={own.arrow}>→</span>
                  {one.now}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {left.length > 0 && (
        <>
          <p className={own.sub}>
            {left.length === 1
              ? tx("Leaves 1 place as it is, for you to change by hand")
              : tx`Leaves ${left.length} places as they are, for you to change by hand`}
          </p>
          <ul className={own.rows} aria-label={tx("Places left as they are")}>
            {left.map((one) => (
              <li key={`${one.file}:${one.line}`}>
                <button
                  type="button"
                  className={own.row}
                  title={tx`Go to ${one.file}, line ${one.line}`}
                  onClick={() => void executeAction("studio.file.goToName", { path: one.file, line: one.line })}
                >
                  <span className={own.place}>
                    {one.file}:{one.line}
                  </span>
                  <span className={own.text}>{one.text}</span>
                  {one.why && <span className={own.why}>{one.why}</span>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p
        className={styles.line}
        data-said={no ? "refused" : undefined}
        role={no ? "alert" : "status"}
        data-testid="studio-file-says"
      >
        {no
          ? no
          : same
            ? tx("Type the new name: a path in the game's folder, with the same ending.")
            : !said
              ? tx("Asking the engine what it would change…")
              : rewrote.length + left.length === 0
                ? tx(
                    "Nothing in the game names it: only the file moves. The game is then loaded again from its files and starts at step 0.",
                  )
                : tx("The game is then loaded again from its files and starts at step 0.")}
      </p>
      <Foot note={said ? tx("Can be taken back, byte for byte") : undefined}>
        <button type="button" className={clsx(kit.btn, kit.forward)} disabled={!said || busy} onClick={rename}>
          {left.length === 0
            ? tx("Rename")
            : left.length === 1
              ? tx("Rename and leave 1 place")
              : tx`Rename and leave ${left.length} places`}
        </button>
      </Foot>
    </>
  );
}

function Named({ file, given }: { file: string; given?: EngineProjectRef[] }) {
  const tx = useTx();
  const refs = useRefs(file, given);
  const said = refs && "said" in refs ? refs.said : null;
  const no = refs && "refused" in refs ? refs.refused : null;
  const all = said?.refs.length ?? 0;
  const count = said ? namedHow(said.refs, null).certain.length : 0;
  return (
    <>
      {said && all > 0 && <Named2 refs={said.refs} />}
      <p
        className={styles.line}
        data-said={no ? "refused" : undefined}
        role={no ? "alert" : "status"}
        data-testid="studio-file-says"
      >
        {no
          ? no
          : !said
            ? tx("Asking the engine where it is named…")
            : count === 0
              ? tx("Nothing in the game names it.")
              : `${count === 1 ? tx("Named in 1 place.") : tx`Named in ${count} places.`}${
                  said.read === "text" ? ` ${tx("The files were read as text, not run.")}` : ""
                }`}
      </p>
      <div className={styles.foot}>
        <button
          type="button"
          className={clsx(kit.btn, kit.forward)}
          // The card is opened to be read: Enter and Esc shut it.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          onClick={closeFileCard}
        >
          {tx("Done")}
        </button>
      </div>
    </>
  );
}

function Remove({ file }: { file: string }) {
  const tx = useTx();
  const refused = useFileCard((s) => s.refused);
  const busy = useFileCard((s) => s.busy);
  const refs = useRefs(file);
  const said = refs && "said" in refs ? refs.said : null;
  const no = refused ?? (refs && "refused" in refs ? refs.refused : null);
  const projectFile = projectFileName();
  const how = said ? namedHow(said.refs, projectFile) : null;
  const holding = how?.holding ?? [];
  const listed = how?.listed ?? 0;
  const maybe = how?.maybe.length ?? 0;
  // The engine takes a file out of the project file's lists only when no made name may load it.
  const stuck = maybe > 0 && listed > 0 && holding.length === 0;
  const undo = shortcutLabel("studio.step.undo");
  const can = said !== null && holding.length === 0 && !stuck && !busy;
  return (
    <>
      {said && said.refs.length > 0 && <Named2 refs={said.refs} />}
      <p
        className={styles.line}
        data-said={no ? "refused" : holding.length > 0 || stuck || maybe > 0 ? "warn" : undefined}
        role={no ? "alert" : "status"}
        data-testid="studio-file-says"
      >
        {no
          ? no
          : !said
            ? tx("Asking the engine where it is named…")
            : holding.length > 0
              ? holding.length === 1
                ? tx(
                    "It is still named in 1 place besides the project file's lists. The engine removes a file only when nothing else names it: change that place first.",
                  )
                : tx`It is still named in ${holding.length} places besides the project file's lists. The engine removes a file only when nothing else names it: change those places first.`
              : stuck
                ? tx`${projectFile ?? ""} lists it, and a script loads a file by a name made as it runs. The engine does not take a file off the lists while such a name may be it: take its name out of ${projectFile ?? ""} first, then remove it here.`
                : maybe > 0
                  ? tx(
                      "Nothing names it for certain. A script loads a file by a name made as it runs: if that name is ever this one, the game says so at that line. The file is deleted; the running game is not changed.",
                    )
                  : listed > 0
                    ? tx(
                        "It leaves the project file's lists and is deleted. The game is then loaded again from its files and starts at step 0.",
                      )
                    : tx("Nothing in the game names it. The file is deleted; the running game is not changed.")}
      </p>
      <Foot
        note={
          can && undo ? (
            <>
              <span className={kit.kbd}>{undo}</span>
              {tx("puts it back")}
            </>
          ) : undefined
        }
      >
        <button
          type="button"
          className={clsx(kit.btn, kit.forward)}
          disabled={!can}
          onClick={() => void executeAction("studio.file.removeNow", { path: file })}
        >
          {tx("Remove")}
        </button>
      </Foot>
    </>
  );
}
