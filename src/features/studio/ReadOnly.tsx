/**
 * The editor around a game opened only to read (home.html, frame w12): what each part of the
 * window shows while nothing of the game has run. All of it is the game's text.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Icon as Glyph } from "@/ui";
import { Icon, type IconName } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { Eye } from "./Eye";
import { FindField } from "./FindField";
import { groupThings, type Row } from "./groups";
import { Chevron } from "./KindTree";
import { kindOf, markOf } from "./kinds";
import { wholeScale } from "./lens";
import { Rulers } from "./Rulers";
import { sceneName } from "./stop";
import { ReadThing } from "./ReadThing";
import { thingAt, useUnopened } from "./Unopened";
import { useReadGame, type TextThing } from "./unrun";
import sign from "./Held.module.css";
import bad from "./Unopened.module.css";
import panel from "./Studio.module.css";
import tree from "./Surface.module.css";
import styles from "./ReadOnly.module.css";

/** In the transport, where the test's line and Record stand: why nothing moves, and the other answer. */
export function NotRunLine() {
  const tx = useTx();
  const name = useProject((s) => s.project?.name ?? "");
  // ⌘⏎ is the other answer's key, as in the question; text being written keeps its own.
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.defaultPrevented) return;
      const on = e.target instanceof HTMLElement ? e.target : null;
      if (on?.closest("input, textarea, [contenteditable], [role=dialog]")) return;
      e.preventDefault();
      void executeAction("studio.game.openAndRun");
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  const what = tx`${name}'s scripts have not run.`;
  const why = tx("They run as it loads and while it plays.");
  return (
    <>
      <span className={styles.say} data-testid="studio-not-run" title={`${what} ${why}`}>
        <Icon name="why" small className={styles.mark} />
        <span>
          <span className={styles.what}>{what}</span> {why}
        </span>
      </span>
      <span className={styles.sep} aria-hidden="true" />
      <button
        type="button"
        className={clsx(kit.btn, kit.forward, styles.run)}
        title={tx("Run it; this folder is not asked again")}
        onClick={() => void executeAction("studio.game.openAndRun")}
      >
        {tx("Open and run")}
        <span className={kit.kbd}>⌘⏎</span>
      </button>
    </>
  );
}

/** The game's text, read when the folder opens and again when it is looked for. */
export function useGameRead() {
  const root = useProject((s) => s.project?.root ?? null);
  const game = useReadGame((s) => (s.root === root ? s.game : null));
  return game;
}

/** The picture's place: the game's frame at its size, empty, and why. */
export function ReadStage({ why }: { why?: string }) {
  const tx = useTx();
  const game = useGameRead();
  const box = useRef<HTMLDivElement>(null);
  const around = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const stage = box.current?.parentElement;
    around.current = (stage as HTMLDivElement | null) ?? null;
    if (!stage || !game) return;
    const measure = () => {
      const style = getComputedStyle(stage);
      const room = (side: "Left" | "Right" | "Top" | "Bottom") => parseFloat(style[`padding${side}`]) || 0;
      const w = stage.clientWidth - room("Left") - room("Right");
      const h = stage.clientHeight - room("Top") - room("Bottom");
      if (w > 0 && h > 0) setWidth(game.width * wholeScale(Math.min(w / game.width, h / game.height)));
    };
    measure();
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watcher?.observe(stage);
    return () => watcher?.disconnect();
  }, [game]);
  const scene = sceneName(game?.scene ?? null);
  return (
    <>
      <div
        ref={box}
        className={styles.frame}
        data-testid="studio-read-frame"
        style={game && width ? { width, aspectRatio: `${game.width} / ${game.height}` } : { visibility: "hidden" }}
      />
      <div className={clsx(kit.tag, styles.tag)} data-testid="studio-read-tag">
        {scene && <b className={styles.tagName}>{scene}</b>}
        <span className={kit.q}>{why ?? tx("no picture: nothing has run")}</span>
      </div>
      {/* The rulers count the game's own frame, as its project file writes it; the zoom is the frame's
          share of that; the view button is where it always is. */}
      {game && width && (
        <>
          <Rulers
            stage={around}
            pic={box}
            picked={null}
            of={{ left: 0, right: game.width, top: game.height, bottom: 0 }}
          />
          <span className={tree.zoomCorner} data-testid="studio-picture-tag">
            {Math.round((width / game.width) * 100)}%
          </span>
          <Eye />
        </>
      )}
    </>
  );
}

/**
 * The inspector: the game itself, as its project file writes it. When the game does not open
 * and the engine names a line in a thing's table, that thing instead.
 */
export function ReadInspector() {
  const tx = useTx();
  const name = useProject((s) => s.project?.name ?? "");
  const game = useGameRead();
  const [open, setOpen] = useState(true);
  const stop = useUnopened();
  const wrong = stop ? thingAt(game?.things ?? [], stop.file, stop.line) : null;
  if (stop && wrong) {
    const parts = Object.fromEntries((game?.things ?? []).map((thing) => [thing.name, thing.parts]));
    const rows = groupThings(
      (game?.things ?? []).map((thing) => ({ id: thing.name, name: thing.name })),
      parts,
    );
    const group = rows.find((row) => row.kind === "group" && row.members.some((m) => m.id === wrong.name));
    return <ReadThing thing={wrong} stop={stop} mark={signOf(wrong)} group={group?.label ?? null} />;
  }
  const project = game?.project ?? "";
  const box = (mark: string | null, value: number) => (
    <span className={panel.num}>
      {mark && <i className={panel.numMark}>{mark}</i>}
      <span className={styles.value}>{value}</span>
    </span>
  );
  return (
    <div className={panel.inspector} data-testid="studio-read-inspector">
      <header className={panel.head}>
        <span className={clsx(panel.headLook, styles.look)} aria-hidden>
          <Icon name="folder" small />
        </span>
        <div className={panel.headWho}>
          <span className={panel.headName}>{name}</span>
          {game && <span className={panel.where}>{tx`${project}, read as text`}</span>}
        </div>
      </header>
      {game && (
        <>
          <section className={panel.part} aria-label={tx("Game")}>
            <div className={panel.partHead}>
              <button type="button" className={panel.partFold} aria-expanded={open} onClick={() => setOpen(!open)}>
                <Glyph name={open ? "chevron-down" : "chevron-right"} size={12} className={panel.partChevron} />
                {tx("Game")}
              </button>
            </div>
            {open && (
              <div className={panel.partBody}>
                <div className={panel.kv}>
                  <span className={panel.kvName}>{tx("Frame")}</span>
                  <span className={clsx(panel.kvValue, styles.pair)}>
                    {box("W", game.width)}
                    {box("H", game.height)}
                  </span>
                </div>
                <div className={panel.kv}>
                  <span className={panel.kvName}>{tx("Scenes")}</span>
                  <span className={panel.kvValue}>{box(null, game.scenes)}</span>
                </div>
                <div className={panel.kv}>
                  <span className={panel.kvName}>{tx("Scripts")}</span>
                  <span className={panel.kvValue}>{box(null, game.scripts)}</span>
                </div>
              </div>
            )}
          </section>
          <section className={panel.part} aria-label={tx("Values")}>
            <div className={panel.partHead}>
              <span className={clsx(panel.partFold, styles.shut)}>
                <Glyph name="chevron-right" size={12} className={panel.partChevron} />
                {tx("Values")}
              </span>
              <span className={panel.partSum}>{tx("appear once it runs")}</span>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

/** A thing's mark, by the parts its table gives it. */
function signOf(thing: TextThing | undefined): IconName {
  const drawn = ["Tilemap", "Sprite", "Text", "Rect", "Node"].find((part) => thing?.parts.includes(part));
  return markOf(kindOf(drawn, thing?.parts.includes("Camera") ?? false));
}

/** How many things the scene's text writes. */
export function useReadCount(): number | null {
  return useGameRead()?.things.length ?? null;
}

/** The left column: the things the scene file writes, each opening at its table. */
export function ReadThings({ at }: { at?: { file: string | null; line: number | null } }) {
  const tx = useTx();
  const game = useGameRead();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<readonly string[]>([]);
  // The thing a problem is written in: marked, and its group open.
  const wrong = thingAt(game?.things ?? [], at?.file ?? null, at?.line ?? null)?.name ?? null;
  const byName = useMemo(() => new Map((game?.things ?? []).map((thing) => [thing.name, thing])), [game]);
  const rows = useMemo(() => {
    const things = game?.things ?? [];
    const parts = Object.fromEntries(things.map((thing) => [thing.name, thing.parts]));
    return groupThings(
      things.map((thing) => ({ id: thing.name, name: thing.name })),
      parts,
    );
  }, [game]);
  const wanted = query.trim().toLowerCase();
  const has = (label: string) => !wanted || label.toLowerCase().includes(wanted);
  const shown = rows.filter((row) =>
    row.kind === "thing" ? has(row.label) : has(row.label) || row.members.some((m) => has(m.id)),
  );
  const show = (name: string) => {
    const thing = byName.get(name);
    if (thing) void executeAction("studio.problems.open", { file: thing.file, line: thing.line });
  };
  const scene = sceneName(game?.scene ?? null);
  const one = (id: string, label: string, deep = false) => (
    <button
      key={id}
      type="button"
      role="option"
      aria-selected={id === wrong}
      data-thing={id}
      data-wrong={id === wrong || undefined}
      className={clsx(tree.thing, deep && tree.inKind, id === wrong && tree.thingPicked)}
      title={tx("Show in Code")}
      onClick={() => show(id)}
    >
      <span className={tree.chevronSpace} />
      <Icon name={signOf(byName.get(id))} small className={tree.rowIcon} />
      <span className={tree.groupName}>{label}</span>
      {id === wrong && (
        <svg className={clsx(sign.sign, bad.bad)} viewBox="0 0 16 16" role="img" aria-label={tx("The problem is here")}>
          <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
        </svg>
      )}
    </button>
  );
  const group = (row: Extract<Row, { kind: "group" }>) => {
    const isOpen = open.includes(row.key) !== row.members.some((m) => m.id === wrong) || wanted !== "";
    return (
      <Fragment key={row.key}>
        <button
          type="button"
          role="option"
          aria-selected={false}
          aria-expanded={isOpen}
          data-group={row.key}
          className={tree.thing}
          onClick={() => setOpen(open.includes(row.key) ? open.filter((key) => key !== row.key) : [...open, row.key])}
        >
          <Chevron open={isOpen} />
          <Icon name="group" small className={tree.rowIcon} />
          <span className={tree.groupName}>{row.label}</span>
          <span className={tree.count}>{row.members.length}</span>
        </button>
        {isOpen && row.members.filter((m) => has(row.label) || has(m.id)).map((m) => one(m.id, m.id, true))}
      </Fragment>
    );
  };
  return (
    <div className={tree.listDocked} role="listbox" aria-label={tx("Things")} data-testid="studio-read-things">
      <FindField query={query} setQuery={setQuery} docked />
      {scene && (
        <div className={clsx(tree.thing, tree.sceneRow)} data-scene={game?.scene ?? undefined}>
          <span className={tree.chevronSpace} />
          <Icon name="scene" small className={tree.rowIcon} />
          <span className={tree.groupName}>{scene}</span>
        </div>
      )}
      {shown.map((row) => (row.kind === "thing" ? one(row.id, row.label) : group(row)))}
      {game && wanted !== "" && shown.length === 0 && <p className={tree.listEmpty}>{tx("Nothing by that name.")}</p>}
    </div>
  );
}
