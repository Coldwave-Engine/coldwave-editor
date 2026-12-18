/**
 * Find anything, ⌘K, as the frame draws it: the bar's field becomes the query; under it, a
 * panel of 752 with what was found in five kinds on the left (things, scripts and lines,
 * assets, actions, settings) and the one in front shown on the right (a thing as the game
 * draws it now, a line among its neighbours, an asset, what an action does); at its foot the
 * keys. Every answer runs a registered action.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { allActions, executeAction, isActionEnabled } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { registerKeyClaim, shortcutLabel, useKeymap } from "@/platform/keymap";
import { appendAgentContextToDraft } from "@/workbench/contributions";
import { drawnIn, type DrawnBox } from "./boxes";
import { shownCanvas } from "./frames";
import {
  findAll,
  marked,
  thingFacts,
  type Found,
  type FoundAction,
  type FoundAsset,
  type FoundSetting,
  type FoundThing,
} from "./findModel";
import { closeFind, ownValues, useFind } from "./findStore";
import { changedText, sizeText } from "./gameFiles";
import { inked, thingAtLine } from "./findLines";
import { useStudioLayout } from "./layout";
import { projectFolder } from "./model";
import { sheet } from "./sheets";
import { useProject } from "@/platform/project";
import { keysCountInFind, keysOfPlace } from "./placeKeys";
import { Icon, type IconName } from "@/ui/kit/Icon";
import { gamesOwn, groupOf, type Row as ThingRow } from "./groups";
import { KIND_GROUPS_FROM, KINDS as THING_KINDS, kindOf } from "./kinds";
import { is3D } from "./space";
import { useThingRows } from "./ThingsList";
import type { StudioAction } from "./actions";
import { useLibrary } from "./library";
import { lineInScene } from "./source";
import { useDock } from "./dock";
import { useStudio } from "./store";
import { drawerOf } from "./drawers";
import { FIND_SWITCHES } from "./findSwitches";
import { useEye, useTileCell } from "./switches";
import { useCamera } from "./view";
import kit from "@/ui/kit/Kit.module.css";
import look from "./Find.module.css";

// An action's mark is the frame's key (named apart: a row's `action:` is read as an action it runs).
const ACTION_MARK: IconName = "key";
const ICON: Record<Found["kind"], IconName> = {
  thing: "thing",
  line: "script",
  asset: "image",
  action: ACTION_MARK,
  setting: "knob",
};

/** The actions Find shows first while nothing is typed, as the frame lists them. */
const FIRST_ACTIONS = ["studio.game.playPause", "studio.step.undo", "studio.step.redo"];

/**
 * The group a thing is under in the Things tree: the like things it is one of, else, once the
 * tree groups by kind, its kind; "" when the tree shows it on its own.
 */
function groupIn(rows: readonly ThingRow[], id: string, kind: () => string): string {
  const key = groupOf(rows, id);
  const row = key ? rows.find((r) => r.kind === "group" && r.key === key) : undefined;
  if (row) return row.label;
  const total = rows.reduce((sum, r) => sum + (r.kind === "thing" ? 1 : r.members.length), 0);
  return total >= KIND_GROUPS_FROM ? kind() : "";
}

/** The answers' words, ready to find in: the game's things, files and assets, the editor's actions and settings. */
function useSources() {
  const tx = useTx();
  const entities = useStudio((s) => s.entities);
  const scene = useStudio((s) => s.scene);
  const images = useStudio((s) => s.images);
  const keys = useStudio((s) => s.keys);
  // Read so the rows follow the switches as they turn.
  const eye = useEye();
  const cell = useTileCell();
  // The camera's own rectangle, in the world's units: what the player sees, however wide the view.
  const camera = useCamera();
  const seenW = camera ? Math.round(camera.right - camera.left) : null;
  const seenH = camera ? Math.round(camera.top - camera.bottom) : null;
  const project = useLibrary((s) => s.project);
  const overrides = useKeymap((s) => s.overrides);
  const openedFrom = useFind((s) => s.from);
  const cameras = useStudio((s) => s.cameras);
  const parts = useFind((s) => s.parts);
  const measures = useFind((s) => s.measures);
  const rows = useThingRows();
  const drawers = useStudio((s) => s.drawers);
  const solid = useStudio((s) => is3D(s.components));
  const texts = useLibrary((s) => s.texts);
  const files = useLibrary((s) => s.files);
  const kinds = useLibrary((s) => s.kinds);
  const uses = useLibrary((s) => s.uses);
  return useMemo(() => {
    const sceneText = scene ? (texts[scene] ?? "") : "";
    const things: FoundThing[] = entities
      .filter((e) => e.name)
      .map((e) => {
        const at = sceneText ? lineInScene(sceneText, e.name!) : null;
        return {
          id: e.id,
          name: e.name!,
          group: groupIn(rows, e.id, () => {
            const kind = kindOf(drawerOf(drawers[e.id], solid), cameras.includes(e.id));
            return tx(THING_KINDS.find((k) => k.kind === kind)!.label);
          }),
          scene: scene?.replace(/^.*\//, "") ?? "",
          line: at === null ? null : at + 1,
          drawn: images[e.id] ? "image" : "thing",
          values: ownValues(parts[e.id]),
        };
      });
    const sources = Object.entries(texts).map(([file, text]) => ({ file, text }));
    const assets: FoundAsset[] = (files ?? [])
      .filter((f) => ["sheet", "picture", "tileset", "sound", "font"].includes(kinds[f.path] ?? ""))
      .map((f) => {
        const kind = kinds[f.path]!;
        const use = uses[f.path]?.[0];
        return {
          path: f.path,
          icon: kind === "sound" ? "sound" : kind === "font" ? "text" : "image",
          // Where it is and what it measures, as the frame says it: "art · 12 × 17", "sounds · 0.2 s".
          // A file in the game's own folder has no folder to name: its measure alone (a font, nothing).
          says:
            kind === "font" ? f.folder : [f.folder, measures[f.path] ?? sizeText(f.size)].filter(Boolean).join(" · "),
          usedBy: use ? (use.what === "thing" ? tx`on ${use.name}` : `${use.file}:${use.line}`) : "",
          user: use ? (use.what === "thing" ? use.name : `${use.file}:${use.line}`) : "",
          changed: f.changed === null ? "" : changedText(f.changed, Date.now()),
        };
      });
    const first = (id: string) => (FIRST_ACTIONS.includes(id) ? FIRST_ACTIONS.indexOf(id) : FIRST_ACTIONS.length);
    const actions: FoundAction[] = (allActions() as StudioAction[])
      .filter((a) => !a.hidden && a.sentence !== false && a.id.startsWith("studio.") && isActionEnabled(a))
      .sort((a, b) => first(a.id) - first(b.id))
      .map((a) => ({
        id: a.id,
        // Its sentence, as declared beside its title: the frame's words for the actions it lists.
        title: tx(a.sentence || a.title),
        key: shortcutLabel(a.id) ?? null,
        description: a.description ? tx(a.description) : "",
      }));
    // The settings as the frame lists them: the two key tables, then the eye's switches.
    const projectText = texts[project] ?? "";
    const keysAt = projectText.split("\n").findIndex((l) => l.trim() === "[input.keys]");
    const keysLines = keysAt < 0 ? [] : projectText.split("\n").slice(keysAt, keysAt + 7);
    const actionsKeyed = keys ? new Set(keys.map((k) => k.action)).size : 0;
    // The editor's keys of the place Find was opened from: the count its list says in its head.
    const editorKeys = keysOfPlace(allActions() as StudioAction[], openedFrom);
    const sized = (row: (typeof FIND_SWITCHES)[number]) =>
      row.sized === "tile"
        ? cell
          ? tx`The ${cell.w} px grid over the picture.`
          : tx("Grid: this game has no tiles")
        : row.sized === "picture" && seenW !== null && seenH !== null
          ? tx`What the player sees: ${seenW} × ${seenH} of the room.`
          : tx(row.description);
    const settings: FoundSetting[] = [
      {
        title: tx("Keys of the game"),
        now: keys ? (actionsKeyed === 1 ? tx("1 action") : tx`${actionsKeyed} actions`) : "",
        place: keysAt < 0 ? "" : `${project}:${keysAt + 1}`,
        description: tx("Which keys drive which action. A script reads the action, never the key."),
        ...(keysAt < 0
          ? { action: "studio.shortcuts" }
          : { at: { file: project, line: keysAt + 1, lines: keysLines } }),
      },
      {
        // The editor's own keys, shown where they are used: the place in front's list of them.
        title: tx("Keys of the editor"),
        now: keysCountInFind(tx, editorKeys),
        place: "",
        description: tx("One table per place: the text, the picture, the rail. A key has one job in a place."),
        action: "studio.shortcuts",
      },
      // The eye's switches: each row runs the switch it names and says its state.
      ...FIND_SWITCHES.map((row) => ({
        title: tx(row.title),
        now: row.on(eye) ? tx("on") : tx("off"),
        place: "",
        description: sized(row),
        action: row.action,
        on: row.on(eye),
        // The Grid has nothing to draw in a game with no tiles: its switch cannot turn.
        idle: row.sized === "tile" && !cell,
      })),
    ];
    return { things, sources, assets, actions, settings };
    // oxlint-disable-next-line react/exhaustive-deps -- the keys are read from the keymap in use (overrides).
  }, [
    entities,
    scene,
    images,
    keys,
    eye,
    cell,
    seenW,
    seenH,
    project,
    overrides,
    openedFrom,
    cameras,
    parts,
    measures,
    rows,
    drawers,
    solid,
    texts,
    files,
    kinds,
    uses,
    tx,
  ]);
}

/** Where the bar's field is: the panel hangs under it, and the query is typed over it. */
function fieldBox(): DOMRect | null {
  // The bar's field marks itself; until it does, it is found by the words it is named by.
  const field =
    document.querySelector("[data-find-field]") ??
    document.querySelector('[aria-label="Search things, assets and actions"]') ??
    document.querySelector('[aria-label="Search files and actions"]');
  return field?.getBoundingClientRect() ?? null;
}

export function FindAnything() {
  const open = useFind((s) => s.open);
  return open ? createPortal(<Panel />, document.body) : null;
}

function Panel() {
  const tx = useTx();
  const query = useFind((s) => s.query);
  const at = useFind((s) => s.at);
  const from = useSources();
  const sections = useMemo(() => findAll(query, from), [query, from]);
  const all = sections.flatMap((s) => s.found);
  const front = all[Math.min(at, all.length - 1)] ?? null;
  // Beside the code a thing opens where it is written first; beside the game it is shown first.
  const code = useStudioLayout((s) => s.layout) === "code";
  const scene = useStudio((s) => s.scene);
  const texts = useLibrary((s) => s.texts);
  // The thing a line of the scene in the game is written for, when the game has it.
  const thingOf = (found: Found): FoundThing | null => {
    if (found.kind !== "line" || found.file !== scene) return null;
    const name = thingAtLine(texts[found.file] ?? "", found.line);
    return (name && from.things.find((t) => t.name === name)) || null;
  };
  const how = (found: Found): Ways => ({ code, shows: thingOf(found)?.id ?? null });
  const input = useRef<HTMLInputElement>(null);
  const [box] = useState(fieldBox);
  useEffect(() => input.current?.focus(), []);
  // Typed in the field, a key is the field's: the game's keys (Escape over the picture) wait.
  useEffect(() => registerKeyClaim((e) => e.target === input.current), []);
  const width = 752;
  const left = box
    ? Math.max(8, Math.min(window.innerWidth - width - 8, box.left + box.width / 2 - width / 2))
    : (window.innerWidth - width) / 2;
  // As the frame's: the panel's border on row 41, four rows of scrim under the bar's line.
  const top = 41;
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (all.length) useFind.setState({ at: (at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (front) void run(front, e.metaKey || e.ctrlKey ? "other" : e.altKey ? "tell" : "main", how(front));
    } else if (e.key === "Escape" || ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey))) {
      // Escape shuts it, and so does ⌘K again, as the frame's field does.
      e.preventDefault();
      e.stopPropagation();
      closeFind();
    }
  };
  // Where each kind's answers start, counted over all kinds.
  const starts = sections.map((_, i) => sections.slice(0, i).reduce((sum, s) => sum + s.found.length, 0));
  return (
    <>
      <div className={look.scrim} onPointerDown={() => closeFind()} />
      <label
        className={look.field}
        style={
          box ? { left: box.left, top: box.top, width: box.width, height: box.height } : { left, top: 6, width: 320 }
        }
      >
        <Icon name="find" small />
        <input
          ref={input}
          className={look.input}
          role="combobox"
          aria-expanded
          aria-controls="vx-find-results"
          aria-label={tx("Find anything: things, scripts and lines, assets, actions, settings")}
          placeholder={tx("Search things, assets and actions")}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => useFind.setState({ query: e.target.value, at: 0 })}
          onKeyDown={key}
        />
        <span className={kit.kbd}>esc</span>
      </label>
      <div className={look.panel} role="dialog" aria-label={tx("Find anything")} style={{ left, top }}>
        <div className={look.results} role="listbox" id="vx-find-results" aria-label={tx("What was found")}>
          {sections.length === 0 && <div className={look.head}>{tx("Nothing found")}</div>}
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
                    key={i}
                    found={found}
                    query={query}
                    selected={i === at}
                    onPoint={() => useFind.setState({ at: i })}
                    onRun={() => void run(found, "main", how(found))}
                  />
                );
              })}
            </div>
          ))}
        </div>
        <div className={look.preview}>
          {front ? (
            <Preview found={front} query={query} />
          ) : query.trim() ? (
            <NothingCalled query={query.trim()} />
          ) : null}
        </div>
        <div className={look.foot}>
          <span className={kit.kbd}>↑↓</span>
          <span data-says="">{tx("move")}</span>
          {front && mainWords(front, tx, code) !== null && (
            <>
              <span className={kit.kbd}>↵</span>
              <span data-says="">{mainWords(front, tx, code)}</span>
            </>
          )}
          {front && otherWords(front, tx, how(front)) !== null && (
            <>
              <span className={kit.kbd}>⌘↵</span>
              <span data-says="">{otherWords(front, tx, how(front))}</span>
            </>
          )}
          {front && (
            <>
              <span className={kit.kbd}>⌥↵</span>
              <span data-says="">{tx("point at it in the conversation")}</span>
            </>
          )}
          <span className={kit.grow} />
          <span className={kit.mn}>{all.length === 1 ? tx("1 found") : tx`${all.length} found`}</span>
        </div>
      </div>
    </>
  );
}

/** How an answer runs here: beside the code or the game, and the thing a line found shows. */
type Ways = { code: boolean; shows: string | null };

/** Whether ↵ opens a thing where it is written: beside the code, when its scene writes it. */
const opensFirst = (thing: FoundThing, code: boolean) => code && thing.line !== null;

/** What ⌘↵ does, in the foot's words; null when it does nothing more than ↵. */
function otherWords(found: Found, tx: ReturnType<typeof useTx>, ways: Ways): string | null {
  if (found.kind === "line") return ways.shows ? tx("show it in the game") : null;
  if (found.kind !== "thing" || found.thing.line === null) return null;
  return ways.code ? tx("show it in the game") : tx`open ${found.thing.scene}:${found.thing.line}`;
}

function mainWords(found: Found, tx: ReturnType<typeof useTx>, code: boolean): string | null {
  if (found.kind === "thing")
    return opensFirst(found.thing, code)
      ? tx`open ${found.thing.scene}:${found.thing.line!}`
      : tx("show it in the game");
  if (found.kind === "line") return tx`open ${found.file}:${found.line}`;
  if (found.kind === "asset") {
    // By its name alone, as the row names it.
    const path = found.asset.path.replace(/^.*\//, "");
    return tx`open ${path}`;
  }
  if (found.kind === "action") return tx("do it");
  // A switch is turned the other way (one that cannot turn offers nothing); a setting written
  // somewhere opens there; else the settings.
  if (found.setting.idle) return null;
  if (found.setting.on !== undefined) return found.setting.on ? tx("turn it off") : tx("turn it on");
  if (found.setting.at) return `${found.setting.at.file}:${found.setting.at.line}`;
  return found.setting.place || tx("the settings");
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
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const icon =
    found.kind === "thing"
      ? found.thing.drawn === "image"
        ? "image"
        : "thing"
      : found.kind === "asset"
        ? found.asset.icon
        : ICON[found.kind];
  const [name, said, end] =
    found.kind === "thing"
      ? [found.thing.name, found.said, found.thing.line !== null ? `${found.thing.scene}:${found.thing.line}` : ""]
      : found.kind === "line"
        ? [found.text, "", `${found.file}:${found.line}`]
        : found.kind === "asset"
          ? [found.asset.path.replace(/^.*\//, ""), found.asset.says, found.asset.usedBy]
          : found.kind === "action"
            ? [found.action.title, "", ""]
            : [found.setting.title, found.setting.now, found.setting.place];
  return (
    <div
      ref={ref}
      role="option"
      aria-selected={selected}
      className={look.row}
      onPointerMove={() => !selected && onPoint()}
      onClick={onRun}
    >
      <Icon name={icon as IconName} small />
      <span className={clsx(look.name, found.kind === "line" && look.code)}>
        <Marked text={name} query={query} />
        {said && (
          <span className={clsx(look.said, found.kind === "setting" && found.setting.idle && look.idle)}>
            <Marked text={said} query={query} />
          </span>
        )}
      </span>
      {found.kind === "action" && found.action.key ? (
        <span className={kit.kbd}>{found.action.key}</span>
      ) : (
        <span className={look.end}>{end}</span>
      )}
    </div>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>{marked(text, query).map(([piece, hit], i) => (hit ? <b key={i}>{piece}</b> : <span key={i}>{piece}</span>))}</>
  );
}

function Preview({ found, query }: { found: Found; query: string }) {
  const tx = useTx();
  const texts = useLibrary((s) => s.texts);
  const scenes = useLibrary((s) => s.scenes);
  const scene = useStudio((s) => s.scene);
  if (found.kind === "thing") return <ThingPreview thing={found.thing} query={query} />;
  if (found.kind === "line") {
    const lines = (texts[found.file] ?? "").split("\n");
    const from = Math.max(0, found.line - 3);
    // A scene's line says so. A script's names no thing: the engine runs it for the whole game.
    const ofScene = found.file === scene || scenes.includes(found.file);
    return (
      <>
        <div className={look.pvHead}>
          <b>{found.file}</b>
          <span>{ofScene ? tx`line ${found.line} · the scene` : tx`line ${found.line}`}</span>
        </div>
        <Source
          lines={lines.slice(from, from + 7)}
          first={from + 1}
          current={found.line}
          query={query}
          file={found.file}
        />
      </>
    );
  }
  if (found.kind === "asset")
    return (
      <>
        <AssetPicture asset={found.asset} />
        <div className={look.pvHead}>
          <b>{found.asset.path.replace(/^.*\//, "")}</b>
          <span>{found.asset.says}</span>
        </div>
        {found.asset.user && <Fact name={tx("Used by")} value={found.asset.user} />}
        {found.asset.changed && <Fact name={tx("Changed")} value={found.asset.changed} />}
      </>
    );
  if (found.kind === "action")
    return (
      <>
        <div className={look.pvHead}>
          <b>{found.action.title}</b>
          <span>{tx("action")}</span>
        </div>
        {found.action.description && <p className={look.pvText}>{found.action.description}</p>}
        {found.action.key && <Fact name={tx("Key")} value={found.action.key} />}
      </>
    );
  return (
    <>
      <div className={look.pvHead}>
        <b>{found.setting.title}</b>
        <span>{found.setting.place || tx("settings")}</span>
      </div>
      <p className={look.pvText}>{found.setting.description}</p>
      {found.setting.now && <Fact name={tx("Now")} value={found.setting.now} />}
      {found.setting.at && (
        <Source
          lines={found.setting.at.lines}
          first={found.setting.at.line}
          current={0}
          query={query}
          file={found.setting.at.file}
        />
      )}
    </>
  );
}

function Fact({ name, value, quiet = false }: { name: string; value: string; quiet?: boolean }) {
  return (
    <div className={look.fact}>
      <span>{name}</span>
      <span className={clsx(quiet && look.quiet)}>{value}</span>
    </div>
  );
}

/** Lines of a file of the game, in the inks the frame gives a script's and a scene's words. */
function Source({
  lines,
  first,
  current,
  query,
  file,
}: {
  lines: string[];
  first: number;
  current: number;
  query: string;
  file: string;
}) {
  const lang = file.endsWith(".toml") ? "toml" : "luau";
  return (
    <div className={look.src}>
      {lines.map((line, i) => (
        <div key={i} className={look.srcLine} data-current={first + i === current || undefined}>
          <span className={look.srcN}>{first + i}</span>
          <span className={look.srcT}>
            {inked(line, lang, query).map((piece, j) => (
              <span key={j} data-ink={piece.ink ?? undefined} data-hit={piece.hit || undefined}>
                {piece.text}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

/** With nothing found: said in the preview, with the game's name and the words typed. */
function NothingCalled({ query }: { query: string }) {
  const tx = useTx();
  const name = useProject((s) => s.project?.name) ?? "";
  return <p className={look.pvText}>{tx`Nothing in ${name} is called “${query}”.`}</p>;
}

/** An asset in front: a picture in whole pixels of its own, as large as fits; a sound or a font, its mark. */
function AssetPicture({ asset }: { asset: FoundAsset }) {
  const project = useStudio((s) => s.project);
  const [image, setImage] = useState<{ path: string; image: HTMLImageElement } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (asset.icon !== "image" || !project) return;
    let current = true;
    void sheet(`${projectFolder(project)}/${asset.path}`).then(
      (got) => current && got && setImage({ path: asset.path, image: got }),
    );
    return () => {
      current = false;
    };
  }, [asset.icon, asset.path, project]);
  const shown = image?.path === asset.path ? image.image : null;
  useEffect(() => {
    const pen = canvas.current?.getContext("2d");
    if (!pen || !shown) return;
    pen.imageSmoothingEnabled = false;
    pen.clearRect(0, 0, shown.naturalWidth, shown.naturalHeight);
    pen.drawImage(shown, 0, 0);
  }, [shown]);
  const [w, h] = shown ? [shown.naturalWidth, shown.naturalHeight] : [0, 0];
  const times = shown ? Math.max(1, Math.floor(Math.min(240 / w, 120 / h))) : 1;
  return (
    <div className={clsx(look.pic, look.big)}>
      {asset.icon !== "image" ? (
        <Icon name={asset.icon === "sound" ? "wave" : "text"} className={look.bigMark} />
      ) : (
        shown && (
          <canvas
            ref={canvas}
            role="img"
            aria-label={asset.path.replace(/^.*\//, "")}
            width={w}
            height={h}
            style={{ width: w * times, height: h * times }}
          />
        )
      )}
    </div>
  );
}

/** Crop of the picture around a thing, three times its pixels, with its outline and name. */
const CROP_W = 111;
const CROP_H = 56;

function ThingPreview({ thing, query }: { thing: FoundThing; query: string }) {
  const tx = useTx();
  const parts = useFind((s) => s.parts[thing.id]);
  const components = useStudio((s) => s.components);
  const facts = useMemo(() => {
    const declared = components.some((c) => c.declared)
      ? new Set(components.filter((c) => c.declared).map((c) => c.name))
      : null;
    // The script that declares a part, by its file's name, when the engine says where.
    const fileOf = (name: string) =>
      components.find((c) => c.name === name)?.declared?.file.replace(/^.*[\\/]/, "") ?? null;
    return thingFacts(parts ?? [], (name) => gamesOwn(name, declared), fileOf);
  }, [parts, components]);
  const picture = useStudio((s) => s.picture);
  const texts = useLibrary((s) => s.texts);
  const scene = useStudio((s) => s.scene);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState<{ id: string; box: DrawnBox | null } | null>(null);
  useEffect(() => {
    if (!picture) return;
    let current = true;
    void drawnIn(picture).then(
      (all) => current && setBox({ id: thing.id, box: all.find((b) => b.id === thing.id) ?? null }),
    );
    return () => {
      current = false;
    };
  }, [picture, thing.id]);
  const shown = box?.id === thing.id ? box.box : null;
  // A box is its middle and its size, y up; the picture's pixels count from its top.
  const x0 = shown && picture ? Math.round(shown.x - CROP_W / 2) : 0;
  const y0 = shown && picture ? Math.round(picture.height - shown.y - CROP_H / 2) : 0;
  const left = shown ? shown.x - shown.w / 2 - x0 : 0;
  const top = shown && picture ? picture.height - shown.y - shown.h / 2 - y0 : 0;
  useEffect(() => {
    const pen = canvas.current?.getContext("2d");
    const from = shownCanvas();
    if (!pen || !from || !shown) return;
    pen.imageSmoothingEnabled = false;
    pen.clearRect(0, 0, CROP_W, CROP_H);
    pen.drawImage(from, x0, y0, CROP_W, CROP_H, 0, 0, CROP_W, CROP_H);
  }, [shown, x0, y0]);
  const lines =
    scene && thing.line !== null ? (texts[scene] ?? "").split("\n").slice(thing.line - 1, thing.line + 2) : [];
  return (
    <>
      {shown && picture && (
        <div className={look.pic}>
          <canvas ref={canvas} width={CROP_W} height={CROP_H} />
          <span
            className={look.outline}
            style={{
              left: left * 3 - 4,
              top: top * 3 - 4,
              width: shown.w * 3 + 8,
              height: shown.h * 3 + 8,
            }}
          />
          <span
            className={clsx(kit.name, look.picName)}
            style={{
              left: left * 3 - 5,
              top: Math.min(144, (top + shown.h) * 3 + 8),
            }}
          >
            {thing.name}
          </span>
        </div>
      )}
      <div className={look.pvHead}>
        <b>{thing.name}</b>
        <span>
          {[thing.group, thing.line !== null ? `${thing.scene}:${thing.line}` : thing.scene]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {facts.map((f) => (
        <Fact
          key={f.name}
          name={f.asName ? f.name : tx(f.name)}
          value={f.marker ? tx("Marker: no fields") : f.value === "none" && !f.asName ? tx("none") : f.value}
          quiet={f.marker}
        />
      ))}
      {lines.length > 0 && thing.line !== null && scene && (
        <Source lines={lines} first={thing.line} current={0} query={query} file={scene} />
      )}
      {!shown && <p className={look.pvText}>{tx("It draws nothing where the picture is now.")}</p>}
    </>
  );
}

/** Runs what an answer does: the main way, the other (⌘↵), or pointing at it in the conversation (⌥↵). */
async function run(found: Found, how: "main" | "other" | "tell", ways: Ways): Promise<void> {
  const show = async (id: string) => {
    if (useStudioLayout.getState().layout !== "studio") await executeAction("studio.layout.studio");
    await executeAction("studio.selectEntity", id);
    await executeAction("studio.view.frame");
  };
  // A switch that cannot turn here offers no ↵: Find stays as it is.
  if (how === "main" && found.kind === "setting" && found.setting.idle) return;
  closeFind();
  if (how === "tell") {
    const said =
      found.kind === "thing"
        ? found.thing.name
        : found.kind === "line"
          ? `${found.file}:${found.line}`
          : found.kind === "asset"
            ? found.asset.path
            : found.kind === "action"
              ? found.action.title
              : found.setting.title;
    if (found.kind === "thing") {
      await executeAction("studio.selectEntity", found.thing.id);
      await executeAction("studio.context.tag");
    } else await appendAgentContextToDraft({ text: `${said} `, references: [] });
    return;
  }
  if (found.kind === "thing") {
    // ⌘↵ is the other of the two: beside the code ↵ opens and ⌘↵ shows, beside the game the reverse.
    const opens = found.thing.line !== null && opensFirst(found.thing, ways.code) === (how === "main");
    if (opens)
      return void (await executeAction("studio.why.open", { file: found.thing.scene, line: found.thing.line }));
    return show(found.thing.id);
  }
  if (found.kind === "line" && how === "other" && ways.shows) return show(ways.shows);
  if (found.kind === "line")
    return void (await executeAction("studio.why.open", { file: found.file, line: found.line }));
  if (found.kind === "asset") {
    if (useDock.getState().panel !== "assets") await executeAction("studio.assets.show");
    await executeAction("studio.assets.pick", { path: found.asset.path });
    // And it is shown as what it is, where the game is.
    await executeAction("studio.viewer.open", { path: found.asset.path });
    return;
  }
  if (found.kind === "action") return void (await executeAction(found.action.id));
  if (found.setting.at)
    return void (await executeAction("studio.why.open", { file: found.setting.at.file, line: found.setting.at.line }));
  if (found.setting.action) await executeAction(found.setting.action);
}
