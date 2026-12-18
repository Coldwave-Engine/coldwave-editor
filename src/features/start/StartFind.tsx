/**
 * The start screen's find, hanging under its bar's field: the field becomes the query, and the
 * panel lists your games, the finished games and the editor's actions. Each row runs an action
 * (`runOf` in `find.ts`), so a row does what its button on the landing does.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { allActions, executeAction, isActionEnabled } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { registerKeyClaim, shortcutLabel, useKeymap } from "@/platform/keymap";
import { Icon, type IconName } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import {
  closeStartFind,
  FIND_ITSELF,
  findAll,
  matched,
  runOf,
  useStartFind,
  type FindAction,
  type FindGame,
  type FindTemplate,
  type Found,
  type Sources,
} from "./find";
import { EMPTY_TEMPLATE, shelved, TEMPLATE_INFO, useStart } from "./model";
import { shortWhen } from "./when";
import look from "./StartFind.module.css";

/** The panel's width: the field's, and more for a long line. */
const WIDTH = 560;
/** A game of yours, a finished game that plays when picked, an action of the editor. */
const ICONS: [Found["kind"], IconName][] = [
  ["game", "scene"],
  ["template", "play"],
  ["action", "spark"],
];
const iconOf = (kind: Found["kind"]): IconName => ICONS.find(([k]) => k === kind)![1];

export function StartFind() {
  const open = useStartFind((s) => s.open);
  return open ? createPortal(<Panel />, document.body) : null;
}

function useSources(): Sources {
  const tx = useTx();
  const recents = useStart((s) => s.recents);
  const ids = useStart((s) => s.templates);
  const empty = useStart((s) => s.empty);
  const abouts = useStart((s) => s.abouts);
  const keymap = useKeymap((s) => s);
  return useMemo(() => {
    const games: FindGame[] = shelved(recents).map((game) => ({
      kind: "game",
      path: game.path,
      name: game.name,
      end: game.openedAtMs ? shortWhen(game.openedAtMs) : "",
    }));
    const templates: FindTemplate[] = [...ids, ...(empty ? [EMPTY_TEMPLATE] : [])].map((id) => {
      const info = TEMPLATE_INFO[id];
      return { kind: "template", id, name: info ? tx(info.name) : id, end: info ? tx(info.line) : (abouts[id] ?? "") };
    });
    const actions: FindAction[] = allActions()
      .filter((a) => !a.hidden && !FIND_ITSELF.includes(a.id) && isActionEnabled(a))
      .map((a) => ({
        kind: "action",
        id: a.id,
        title: a.verbatim ? a.title : tx(a.title),
        end: shortcutLabel(a.id) ?? "",
        keywords: a.keywords ?? [],
      }));
    return { games, templates, actions };
    // The keymap is read through shortcutLabel: a change of it redraws the keys.
  }, [recents, ids, empty, abouts, keymap, tx]);
}

/** The bar's field and the bar under which the scrim starts. */
function fieldBoxes(): { field: DOMRect; bar: DOMRect } | null {
  const field = document.querySelector<HTMLElement>("[data-start-find]");
  const bar = field?.parentElement;
  return field && bar ? { field: field.getBoundingClientRect(), bar: bar.getBoundingClientRect() } : null;
}

function Panel() {
  const tx = useTx();
  const query = useStartFind((s) => s.query);
  const at = useStartFind((s) => s.at);
  const from = useSources();
  const sections = useMemo(() => findAll(query, from), [query, from]);
  const all = sections.flatMap((s) => s.found);
  const asked = query.trim();
  const front = all[Math.min(at, all.length - 1)] ?? null;
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [boxes] = useState(fieldBoxes);
  useEffect(() => input.current?.focus(), []);
  // Typed in the field, a key is the field's.
  useEffect(() => registerKeyClaim((e) => e.target === input.current), []);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at, query]);
  const field = boxes?.field;
  const left = field
    ? Math.max(8, Math.min(window.innerWidth - WIDTH - 8, field.left + field.width / 2 - WIDTH / 2))
    : (window.innerWidth - WIDTH) / 2;
  const top = (field?.bottom ?? 40) + 6;
  const run = (found: Found) => {
    closeStartFind();
    const { id, arg } = runOf(found);
    void executeAction(id, arg);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (all.length) useStartFind.setState({ at: (at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (front) run(front);
    } else if (e.key === "Escape" || ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey))) {
      // Escape shuts it, and so does ⌘K again.
      e.preventDefault();
      e.stopPropagation();
      closeStartFind();
    }
  };
  const starts = sections.map((_, i) => sections.slice(0, i).reduce((sum, s) => sum + s.found.length, 0));
  return (
    <>
      <div className={look.scrim} style={{ top: boxes?.bar.bottom ?? 37 }} onPointerDown={() => closeStartFind()} />
      <label
        className={look.field}
        style={
          field
            ? { left: field.left, top: field.top, width: field.width, height: field.height }
            : { left, top: 6, width: WIDTH }
        }
      >
        <Icon name="find" small />
        <input
          ref={input}
          className={look.input}
          role="combobox"
          aria-expanded
          aria-controls="vx-start-find-results"
          aria-label={tx("Find a game, a template or an action")}
          placeholder={tx("Find a game, a template or an action")}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => useStartFind.setState({ query: e.target.value, at: 0 })}
          onKeyDown={key}
        />
        <span className={kit.kbd}>esc</span>
      </label>
      <div className={look.panel} role="dialog" aria-label={tx("Find")} style={{ left, top, width: WIDTH }}>
        <div
          ref={list}
          className={look.results}
          role="listbox"
          id="vx-start-find-results"
          aria-label={tx("What was found")}
        >
          {sections.length === 0 && <p className={look.none}>{tx`Nothing is called “${asked}”.`}</p>}
          {sections.map((section, k) => (
            <div key={section.head} role="group" aria-label={tx(section.head)}>
              <div className={look.head}>
                {tx(section.head)}
                <span>{section.found.length}</span>
              </div>
              {section.found.map((found, j) => {
                const i = starts[k]! + j;
                return (
                  <Row
                    key={`${found.kind}:${found.kind === "game" ? found.path : found.id}`}
                    found={found}
                    query={query}
                    selected={i === at}
                    onPoint={() => useStartFind.setState({ at: i })}
                    onRun={() => run(found)}
                  />
                );
              })}
            </div>
          ))}
        </div>
        <div className={look.foot}>
          <span className={kit.kbd}>↑↓</span>
          <span>{tx("move")}</span>
          {front && (
            <>
              <span className={kit.kbd}>↵</span>
              <span>{tx(front.kind === "game" ? "open" : front.kind === "template" ? "put in front" : "run")}</span>
            </>
          )}
          <span className={kit.grow} />
          <span className={kit.mn}>{all.length === 1 ? tx("1 found") : tx`${all.length} found`}</span>
        </div>
      </div>
    </>
  );
}

function Row({
  found,
  query,
  selected,
  onPoint,
  onRun,
}: {
  found: Found;
  query: string;
  selected: boolean;
  onPoint: () => void;
  onRun: () => void;
}) {
  const name = found.kind === "action" ? found.title : found.name;
  const bold = matched(name, query);
  return (
    <div
      role="option"
      aria-selected={selected}
      className={look.row}
      onPointerMove={selected ? undefined : onPoint}
      onClick={onRun}
    >
      <Icon name={iconOf(found.kind)} small />
      <span className={look.name}>
        {bold ? (
          <>
            {bold[0]}
            <b>{bold[1]}</b>
            {bold[2]}
          </>
        ) : (
          name
        )}
      </span>
      {found.kind === "template" ? (
        <span className={look.line}>{found.end}</span>
      ) : found.kind === "action" ? (
        found.end && <span className={`${kit.kbd} ${look.key}`}>{found.end}</span>
      ) : (
        <span className={look.when}>{found.end}</span>
      )}
    </div>
  );
}
