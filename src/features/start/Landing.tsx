import { departFrom } from "@/platform/travel";
/**
 * The start screen (home.html, frames w1 and w9, with the composer brought up to its top): first
 * the way to say the game you want; then the game in front, with the finished games to start
 * from beside it (the game you left at the moment you left it with Continue, or a finished game
 * playing, with its name to make it by, w3); under it your games, those opened here as cards
 * whose recorded runs scrub under the pointer and those found on this computer.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { currentEngineSettings, gamesFolder, useEngineSettings } from "@/platform/engineSettings";
import { gamePicture } from "@/platform/gamePictures";
import type { EngineKeyBinding, EngineMoment, EngineRunStrip, EngineStripPicture, RecentProject } from "@/platform/ipc";
import { Icon, type IconName } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import {
  frontOf,
  loadStart,
  namingPath,
  offered,
  refreshEngine,
  shelved,
  TEMPLATE_INFO,
  tildify,
  useStart,
  templateStill,
} from "./model";
import { clock, leftWhen, shortWhen, steps } from "./when";
import { DamagedFront, NoEngineFront } from "./EngineFronts";
import { keyChanged, pointerMoved, pointerPressed, setKeyboard, stageState, usePlaying } from "./play";
import { StageSays } from "./StageSays";
import { readFacts, type FolderFacts } from "./Trust";
import { useBelow } from "./below";
import { GamesBelow } from "./GamesBelow";
import { sceneWord, type SceneWord } from "./sceneWord";
import { useRoom } from "./room";
import { Picture } from "./Picture";
import { StartComposer, useChosenAgent } from "./StartComposer";
import { YourGames } from "./YourGames";
import { lookForGames } from "./scan";
import { HoldLabels, trialDetail, useGameNotes, useNeedsYou } from "./SessionAgents";
import { awayHeight, openGameFor, useAwayLines, WhileAway } from "./WhileAway";
import { watchGameAgents } from "./gameAgents";
import styles from "./Landing.module.css";
import looks from "./StartLooks.module.css";

/** The engine's fixed rate: a step is a sixtieth of a second of the game. */
const STEPS_PER_SECOND = 60;

/** The picture under the pointer of a strip, and where along it the pointer is (0 to 1). */
function useRun(strip: readonly EngineStripPicture[] | undefined) {
  const [at, setAt] = useState<number | null>(null);
  const shown = strip?.length && at !== null ? strip[Math.round(at * (strip.length - 1))]! : null;
  const move = (e: PointerEvent<HTMLElement>) => {
    if (!strip?.length) return;
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)));
  };
  return { at, shown, move, leave: () => setAt(null) };
}

/** How wide the stage's picture is, for the rail under it (room.ts). */
const StageWidth = createContext(640);

export function Landing() {
  const tx = useTx();
  const landRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { frostPath, startComposer: place } = useEngineSettings();
  const landing = place === "landing";
  const focused = place !== "panel" && !landing;
  const awayLines = useAwayLines((s) => s.lines);
  const room = useRoom(landRef, scrollRef, focused, landing, landing ? awayHeight(awayLines) : 0);
  const state = useStart();
  const below = useBelow((s) => s.note !== null);
  const { recents, templates, abouts, engine, home, naming, busy } = state;
  useEffect(() => void loadStart(), []);
  useEffect(() => void refreshEngine(frostPath), [frostPath]);

  const games = shelved(recents);
  const front = frontOf(state);
  const where = gamesFolder(currentEngineSettings(), home);
  const folder = tildify(where, home);
  // The agents' conversations on your games: the start screen has no project of its own to hear them by.
  const watched = games
    .slice(0, 12)
    .map((g) => g.path)
    .join("\n");
  useEffect(() => watchGameAgents(watched ? watched.split("\n") : []), [watched]);
  // Your games where they are: looked for once the home folder is known, kept, looked for again on request.
  useEffect(() => void lookForGames(home, where), [home, where]);
  const finished = offered(templates.concat(state.empty ? ["blank"] : []));
  const noEngine = engine !== null && !engine.frost;
  // The dock names the engine by its revision alone: `engine r80`.
  // A first run with no engine: no games yet, and the finished games come with the engine.
  const first0 = noEngine && !games.length && !finished.length;
  const revision = engine?.frostVersion?.match(/\br\d+\b/)?.[0] ?? null;

  // A finished game in front is one to name: its name waits in the field.
  const pickedTemplate = front && "template" in front ? front.template : null;
  useEffect(() => {
    if (pickedTemplate && naming?.template !== pickedTemplate)
      void executeAction("start.front", { template: pickedTemplate, pin: false });
  }, [pickedTemplate, naming?.template]);
  // The name waited in the landing's own field: when the landing goes (a project opened, or was
  // put back as the app loaded again), the question goes with it, never left to stand over the project.
  useEffect(() => () => void executeAction("start.cancelNaming"), []);

  const open = (game: RecentProject, step?: number) =>
    void executeAction("start.openRecent", { path: game.path, name: game.name, ...(step ? { step } : { left: true }) });
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const on = e.target as HTMLElement;
    if (on.tagName === "INPUT" || on.tagName === "TEXTAREA" || busy) return;
    const at = front && "game" in front ? games.findIndex((g) => g.path === front.game) : -1;
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && games.length) {
      e.preventDefault();
      const next = at < 0 ? 0 : (at + (e.key === "ArrowLeft" ? games.length - 1 : 1)) % games.length;
      void executeAction("start.front", { game: games[next]!.path });
    } else if (e.key === "Enter" && at >= 0 && on.tagName !== "BUTTON") {
      e.preventDefault();
      departFrom(e.currentTarget.querySelector('[data-testid="start-stage"]'));
      open(games[at]!);
    }
  };

  // The finished games: a column of their own on the landing (over the composer), else a strip.
  const finishedHead = (
    <div
      className={`${kit.head} ${styles.rightHead}`}
      title={tx(
        "Each is a whole small game whose test passes. Pick one and it plays here; nothing is made until you name it.",
      )}
    >
      <span className={kit.title}>{tx("Start from a finished game")}</span>
      <span className={kit.grow} />
      {!first0 && <span className={`${kit.count} ${styles.finishedCount}`}>{finished.length}</span>}
    </div>
  );
  const finishedList = (
    <div role="listbox" aria-label={tx("Finished games to start from")} className={styles.tpls} data-part="tpls">
      {finished.map((id) => (
        <button
          type="button"
          key={id}
          role="option"
          aria-selected={pickedTemplate === id}
          className={styles.tpl}
          data-part="tpl"
          title={TEMPLATE_INFO[id] ? tx(TEMPLATE_INFO[id].line) : (abouts[id] ?? undefined)}
          onClick={() => void executeAction("start.front", { template: id })}
        >
          <Picture
            url={templateStill(state, id)}
            className={styles.tplPic}
            data-part="tplPic"
            waiting={!!engine?.frost && !engine.frostProblem && !(id in state.templatePictures)}
          />
          <span>
            <b>{tx(TEMPLATE_INFO[id]?.name ?? id)}</b>
            <span>{TEMPLATE_INFO[id] ? tx(TEMPLATE_INFO[id].line) : (abouts[id] ?? "")}</span>
          </span>
        </button>
      ))}
    </div>
  );
  return (
    <StageWidth.Provider value={room.stage}>
      <div
        ref={landRef}
        style={
          {
            "--stage-w": `${room.stage}px`,
            "--meta-w": `${room.meta}px`,
            "--panel-w": `${room.panel}px`,
          } as CSSProperties
        }
        className={`${styles.land} ${looks.looks}`}
        tabIndex={-1}
        onKeyDown={keys}
        data-narrow={room.narrow || undefined}
        data-place={landing ? "landing" : focused ? "focused" : "panel"}
        data-look={place}
        data-testid="start-landing"
      >
        <div ref={scrollRef} className={styles.scroll} data-part="scroll">
          <div className={styles.page} data-part="page">
            {focused && <StartComposer waits={first0} count={finished.length} place="focused" />}
            <div className={styles.front} data-part="front">
              {engine?.damaged ? (
                <DamagedFront damage={engine.damaged} />
              ) : front && "game" in front ? (
                <GameFront game={games.find((g) => g.path === front.game)!} noEngine={noEngine} open={open} />
              ) : front ? (
                <TemplateFront id={front.template} noEngine={noEngine} />
              ) : first0 ? (
                <NoEngineFront />
              ) : null}
            </div>
            {/* While you were away: what the agents did on the session's game since the person last looked. */}
            {landing && front && "game" in front
              ? (() => {
                  const game = games.find((g) => g.path === front.game);
                  if (!game) return null;
                  const left = state.shelf[game.path]?.moment?.keptAtMs ?? game.openedAtMs;
                  return (
                    <WhileAway
                      folder={game.path}
                      left={left}
                      open={() => openGameFor(game.path, game.name)}
                      openAt={(step) => openGameFor(game.path, game.name, step)}
                    />
                  );
                })()
              : null}
            {!landing && (
              <aside className={styles.right} data-part="right" aria-label={tx("Start from a finished game")}>
                {finishedHead}
                {finishedList}
                {first0 && <p className={styles.note}>{tx("The finished games come with the engine.")}</p>}
              </aside>
            )}
            <YourGames
              recent={games.map((game) => (
                <Card
                  key={game.path}
                  game={game}
                  on={!!front && "game" in front && front.game === game.path}
                  open={open}
                />
              ))}
              paths={games.map((g) => g.path)}
              error={state.error}
              onLook={() => void lookForGames(home, where, true)}
              rows={place === "sidebar" ? 8 : undefined}
              lines={landing ? 1 : undefined}
            />
          </div>
        </div>
        {landing ? (
          <StartComposer waits={first0} count={finished.length} place="landing" head={finishedHead}>
            {finishedList}
            <p className={styles.note}>
              {first0
                ? tx("The finished games come with the engine.")
                : tx(
                    "Each is a whole small game whose test passes. Pick one and it plays here; nothing is made until you name it.",
                  )}
            </p>
          </StartComposer>
        ) : (
          !focused && <StartComposer waits={first0} count={finished.length} />
        )}
        <div className={styles.dock}>
          <span>
            {tx("Your games are in")}
            <span className={`${kit.mn} ${styles.dockPath}`}>{folder}</span>
          </span>
          <span className={kit.grow} />
          {noEngine ? (
            <span className={styles.dockEngine}>
              <span>{engine?.damaged ? tx("The engine is damaged") : tx("Engine not found")}</span>
              <button type="button" className={styles.link} onClick={() => void executeAction("studio.engine.choose")}>
                {tx("Choose the engine…")}
              </button>
            </span>
          ) : below ? (
            <GamesBelow />
          ) : (
            revision && <span className={kit.mn}>{tx`engine ${revision}`}</span>
          )}
        </div>
      </div>
    </StageWidth.Provider>
  );
}

/** What the landing says of a game besides its picture: lines in the left column, and the card's one line. */
interface StateLine {
  icon: IconName;
  tone?: "ok" | "bad" | "warn";
  text: string;
  small?: string;
}

/** The lines the editor kept of a game: its trial, its test, or that its files changed since. */
function stateLines(
  tx: ReturnType<typeof useTx>,
  moment: EngineMoment | null,
  run: EngineRunStrip | undefined,
  recorded: number | null,
  agents: { detail: string | null; needs: { who: string; asks: string | null } | null } = {
    detail: null,
    needs: null,
  },
): { lines: StateLine[]; card: StateLine | null } {
  const lines: StateLine[] = [];
  // An agent on the game waits on the person: said first on the card, after the trial in the column.
  const { who } = agents.needs ?? { who: "" };
  const needs: StateLine | null = agents.needs
    ? { icon: "why", tone: "warn", text: tx`${who} needs you`, small: agents.needs.asks ?? undefined }
    : null;
  if (run?.changed) {
    const file = run.changedFile ?? "";
    const when = run.changedAtMs ? leftWhen(run.changedAtMs) : "";
    const line: StateLine = {
      icon: "pen",
      text: tx("The game's files changed since"),
      small: [file, when].filter(Boolean).join(", "),
    };
    return { lines: [line], card: { icon: "pen", text: tx("Files changed since") } };
  }
  const trial = moment?.notes?.trial ?? 0;
  if (trial > 0) {
    const file = moment?.notes?.trialFile ?? "";
    lines.push({
      icon: "pen",
      text: trial === 1 ? tx("1 change on trial") : changesOnTrial(tx, trial),
      // Whose, its files and their lines, as the game's window kept them; else the file.
      small: agents.detail ?? file,
    });
  }
  if (needs) lines.push(needs);
  const test = moment?.notes?.test ?? null;
  let card: StateLine | null = null;
  // A file with no recorded run played nothing: it is in no count, and a game whose every file
  // is one has no test to speak of, neither passing nor failing.
  const played = test ? test.runs - (test.noReplay ?? 0) : 0;
  if (test && played <= 0) {
    lines.push({ icon: "rec", text: tx("No run recorded yet") });
  } else if (test) {
    const { failed } = test;
    const runs = played;
    const passed = runs - failed;
    const step = test.step !== null ? steps(test.step) : null;
    const count = recorded ? steps(recorded) : null;
    if (test.own && test.passed) {
      // The game's test is the run it records, as the transport says it.
      const text = tx("The run is the test, and it passes");
      lines.push({
        icon: "okc",
        tone: "ok",
        text,
        small: count ? tx`${passed} of ${runs} · ${count} steps` : undefined,
      });
      card = { icon: "okc", tone: "ok", text: tx("The run passes its test") };
    } else if (test.own) {
      const text = step
        ? tx`The run is the test, and it fails at step ${step}`
        : tx("The run is the test, and it fails");
      lines.push({ icon: "fail", tone: "bad", text, small: test.line || undefined });
      card = {
        icon: "fail",
        tone: "bad",
        text: step ? tx`The run fails at step ${step}` : tx("The run fails its test"),
      };
    } else if (test.passed) {
      const text = tx`${runs} of ${runs} tests pass`;
      lines.push({ icon: "okc", tone: "ok", text, small: count ? tx`${count} steps, recorded` : undefined });
      card = { icon: "okc", tone: "ok", text };
    } else {
      lines.push({
        icon: "fail",
        tone: "bad",
        text: step ? tx`${failed} of ${runs} tests fails at step ${step}` : tx`${failed} of ${runs} tests fails`,
        small: test.line || undefined,
      });
      card = {
        icon: "fail",
        tone: "bad",
        text: step ? tx`${failed} of ${runs} fails at step ${step}` : tx`${failed} of ${runs} fails`,
      };
    }
  }
  if (needs) return { lines, card: { icon: needs.icon, tone: needs.tone, text: needs.text } };
  return { lines, card: card ?? (lines[0] ? { icon: lines[0].icon, text: lines[0].text } : null) };
}

/**
 * Whether the list of a folder's project files (the one the game opens with first) shows that a
 * choice was kept: game.toml leads until another file is opened in its place, so another file
 * leading a list that holds game.toml was opened last. Anything else leads by the door's own
 * order, and nothing says it was ever chosen.
 */
export function knownChosen(projects: readonly string[]): boolean {
  return projects[0] !== "game.toml" && projects.includes("game.toml");
}

/**
 * A folder that holds more than one game (game.toml and game3d.toml): how many, and which.
 * The first is the one the game opens with: "opened last" only where the list shows that.
 */
function projectsLine(tx: ReturnType<typeof useTx>, projects: readonly string[]): StateLine[] {
  if (projects.length < 2) return [];
  const count = projects.length;
  const [first, ...rest] = projects;
  const leads = knownChosen(projects) ? tx`${first}, opened last` : tx`${first}, the one it opens`;
  return [{ icon: "file", text: tx`${count} project files`, small: `${leads} · ${rest.join(", ")}` }];
}

/** A card's quiet line: when, after how many games the folder holds when it holds several ("2 projects · 3 Nov"). */
function cardWhen(tx: ReturnType<typeof useTx>, projects: number, when: string): string {
  return projects > 1 ? tx`${projects} projects · ${when}` : when;
}

/** "3 changes on trial", in the words the transport uses. */
function changesOnTrial(tx: ReturnType<typeof useTx>, count: number): string {
  return tx`${count} changes on trial`;
}

function Line({ line }: { line: StateLine }) {
  return (
    <div className={styles.state} data-tone={line.tone}>
      <Icon name={line.icon} small />
      <div>
        <span>{line.text}</span>
        {line.small ? <small>{line.small}</small> : null}
      </div>
    </div>
  );
}

/** The game in front: what it is, where you left it, and Continue; its picture on the stage. */
function GameFront({
  game,
  noEngine,
  open,
}: {
  game: RecentProject;
  noEngine: boolean;
  open: (game: RecentProject, step?: number) => void;
}) {
  const tx = useTx();
  const kept = useStart((s) => s.shelf[game.path]);
  const run = useStart((s) => s.strips[game.path]);
  const busy = useStart((s) => s.busy);
  const scrub = useRun(run?.pictures);
  const moment = kept?.moment ?? null;
  const changed = run?.changed ?? false;
  const left = moment?.keptAtMs ?? game.openedAtMs;
  const seconds = (step: number) => step / STEPS_PER_SECOND;
  const time = moment ? clock(moment.seconds ?? seconds(moment.step)) : "";
  const at = moment
    ? `${moment.scene ?? ""}${moment.scene ? " · " : ""}${time} · step ${steps(moment.step)}`
    : tx("as it looked");
  const when = left ? leftWhen(left) : "";
  // A game's states are said once the engine has answered (home w0b), not at the first paint.
  const answered = useStart((s) => s.engine !== null);
  const needs = useNeedsYou(game.path);
  const notes = useGameNotes(game.path);
  const agents = { detail: trialDetail(notes), needs };
  const { lines } = answered ? stateLines(tx, moment, run, kept?.runSteps ?? null, agents) : { lines: [] };
  const shownTime = scrub.shown ? clock(seconds(scrub.shown.step)) : "";
  const shownStep = scrub.shown ? steps(scrub.shown.step) : "";
  // Opened with only its files read: nothing of it has run, so there is no picture, no moment
  // and no rail, and what the landing says comes from its files (home w13).
  const unrun = useStart((s) => !!s.unrun[game.path]);
  const [facts, setFacts] = useState<FolderFacts | null>(null);
  useEffect(() => {
    if (!unrun) return;
    let live = true;
    void readFacts(game.path).then((read) => live && setFacts(read));
    return () => {
      live = false;
    };
  }, [unrun, game.path]);
  const home = useStart((s) => s.home);
  const replays = !unrun && !changed && moment && moment.step > 0;
  const opened = game.openedAtMs ? leftWhen(game.openedAtMs) : "";
  const place = tildify(game.path, home);
  const shown: StateLine[] = unrun
    ? [
        { icon: "why", tone: "warn", text: tx("Its scripts have not run"), small: tx`opened to read, ${opened}` },
        ...(facts
          ? [
              {
                icon: "folder" as const,
                text: tx`From ${place}`,
                small: [
                  countOf(tx, facts.scenes, "scene"),
                  countOf(tx, facts.scripts.length, "script"),
                  countOf(tx, facts.pictures, "picture"),
                ].join(" · "),
              },
            ]
          : []),
      ]
    : [...lines, ...projectsLine(tx, kept?.projects ?? [])];
  return (
    <>
      <div className={styles.meta} data-part="meta">
        <div className={styles.name} data-part="name">
          {game.name}
        </div>
        <div className={`${kit.mn} ${styles.at}`}>{unrun ? place : at}</div>
        {left ? <div className={styles.ago}>{tx`You left it ${when}`}</div> : null}
        <div className={styles.states} data-part="states" data-testid="start-front-states">
          {shown.map((line) => (
            <Line key={line.text} line={line} />
          ))}
        </div>
        <span className={styles.gap} />
        <div className={styles.go} data-part="go">
          {noEngine ? (
            <>
              <button
                type="button"
                className={`${kit.btn} ${kit.forward}`}
                onClick={() => void executeAction("studio.engine.choose")}
              >
                {tx("Choose the engine…")}
              </button>
              <span className={kit.q}>{tx("No engine was found")}</span>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`${kit.btn} ${kit.forward} ${styles.pri}`}
                disabled={!!busy}
                onClick={(event) => {
                  departFrom(
                    event.currentTarget
                      .closest('[data-testid="start-landing"]')
                      ?.querySelector('[data-testid="start-stage"]') ?? null,
                  );
                  open(game);
                }}
                data-testid="start-continue"
              >
                {tx("Continue")}
                <span className={kit.kbd}>⏎</span>
              </button>
              <span className={kit.q}>
                {unrun
                  ? tx("opens it to read; nothing runs")
                  : replays
                    ? tx`replays your session to ${time}`
                    : tx("it opens at the start")}
              </span>
            </>
          )}
        </div>
      </div>
      <div
        className={styles.stage}
        data-part="stage"
        data-still={!run?.pictures.length || undefined}
        onPointerMove={scrub.move}
        onPointerLeave={scrub.leave}
        onClick={(event) => {
          departFrom(event.currentTarget);
          open(game, scrub.shown?.step);
        }}
        data-testid="start-stage"
        data-game-picture={game.path}
      >
        <Picture url={scrub.shown?.url ?? gamePicture(game.path)} />
        {/* On the kept picture, the agents' names on what their hands were on; not on a scrubbed one. */}
        {!scrub.shown && !unrun && !changed ? <HoldLabels notes={notes} /> : null}
        {scrub.shown && (
          <span className={kit.tag} style={{ left: 10, top: 10 }}>
            <span className={`${kit.mn} ${kit.b}`}>{shownTime}</span>
            <span className={kit.q}>{tx`step ${shownStep} · press to open here`}</span>
          </span>
        )}
      </div>
      {/* The session's length is the moment's: the rail is there from the first paint. */}
      {replays ? <Rail length={moment!.step} moment={moment!.step} at={scrub.at} /> : null}
    </>
  );
}

/** Under the stage: the session's seconds, where you left it in red, the pointer in ink. */
function Rail({ length, moment, at }: { length: number; moment: number; at: number | null }) {
  const width = useContext(StageWidth);
  const seconds = length / STEPS_PER_SECOND;
  const major = seconds <= 12 ? 1 : seconds <= 45 ? 5 : seconds <= 100 ? 10 : 20;
  const x = (s: number) => Math.min(width - 0.5, Math.round((s / seconds) * width) + 0.5);
  const ticks: { x: number; label: string | null }[] = [];
  for (let s = 0; s <= seconds + 1e-6; s += major / 2) {
    const whole = Math.abs(s / major - Math.round(s / major)) < 1e-6;
    ticks.push({ x: x(s), label: whole && s < seconds - major * 0.45 ? clock(s).replace(/\.0$/, "") : null });
  }
  return (
    <svg className={styles.rail} data-part="rail" width={width} height={24} viewBox={`0 0 ${width} 24`} aria-hidden>
      <path d={`M0 .5H${width}`} stroke="var(--ln)" />
      {ticks.map((t) => (
        <g key={t.x}>
          <path d={`M${t.x} 0V${t.label ? 6 : 3}`} stroke="var(--ln3)" />
          {t.label && (
            <text x={t.x + 3} y={17}>
              {t.label}
            </text>
          )}
        </g>
      ))}
      {at !== null && <path d={`M${Math.round(at * width) + 0.5} 0V22`} stroke="var(--ink2)" />}
      <g transform={`translate(${Math.min(width - 5, Math.round((moment / length) * width))} 0)`}>
        <path d="M.5 0V22" stroke="var(--red)" />
        <path d="M-4 0h9v5l-4.5 4L-4 5z" fill="var(--red)" />
      </g>
    </svg>
  );
}

/** One of your games on the shelf: its picture, its session under the pointer, when you last had it. */
function Card({
  game,
  on,
  open,
}: {
  game: RecentProject;
  on: boolean;
  open: (game: RecentProject, step?: number) => void;
}) {
  const tx = useTx();
  const run = useStart((s) => s.strips[game.path]);
  const kept = useStart((s) => s.shelf[game.path]);
  const moment = kept?.moment ?? null;
  const scrub = useRun(run?.pictures);
  const time = scrub.shown ? clock(scrub.shown.step / STEPS_PER_SECOND) : "";
  const answered = useStart((s) => s.engine !== null);
  const unrun = useStart((s) => !!s.unrun[game.path]);
  const needs = useNeedsYou(game.path);
  const { card }: { card: StateLine | null } = unrun
    ? { card: { icon: "why", tone: "warn", text: tx("Not run yet") } }
    : answered
      ? stateLines(tx, moment, run, kept?.runSteps ?? null, { detail: null, needs })
      : { card: null };
  // A session to come back to: its rail is drawn from the first paint, scrubbed once drawn.
  const scrubs = !!moment && moment.step > 0 && !run?.changed;
  return (
    <div
      className={styles.card}
      data-part="card"
      role="option"
      aria-selected={on}
      data-on={on || undefined}
      data-still={!scrubs || undefined}
      aria-label={game.name}
      onClick={(event) => {
        departFrom(event.currentTarget.querySelector('[data-testid="start-scrub"]'));
        open(game, scrub.shown?.step);
      }}
      onFocus={() => void executeAction("start.front", { game: game.path })}
    >
      <div
        className={styles.cardPic}
        data-part="cardPic"
        onPointerMove={scrub.move}
        onPointerLeave={scrub.leave}
        data-testid="start-scrub"
        data-game-picture={game.path}
        data-step={scrub.shown?.step}
      >
        <Picture url={scrub.shown?.url ?? gamePicture(game.path)} />
        {scrub.shown && (
          <span className={styles.cardTime} data-testid="start-scrub-step">
            {time}
          </span>
        )}
      </div>
      <i className={styles.cardRail} data-part="cardRail" style={scrubs ? undefined : { visibility: "hidden" }}>
        {scrubs ? <i className={styles.now} style={{ left: "100%" }} /> : null}
        {scrub.at !== null ? (
          <i className={styles.atMark} style={{ left: `${scrub.at * 100}%` }} data-testid="start-pointer-tick" />
        ) : null}
      </i>
      <div className={styles.l1} data-part="l1">
        <b>{game.name}</b>
        {game.openedAtMs ? <span>{cardWhen(tx, kept?.projects?.length ?? 0, shortWhen(game.openedAtMs))}</span> : null}
      </div>
      <div className={styles.l2} data-tone={card?.tone}>
        {card ? (
          <>
            <Icon name={card.icon} small />
            <span>{card.text}</span>
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * What Make it does, as the frame says it: "Copied, checked and tested in about a second". The
 * time is the engine's on the copy playing here (copy, check, test), once it has done them.
 */
function makeLine(
  tx: ReturnType<typeof useTx>,
  recorded: number | null,
  live: { played: { madeMs: number | null } | null; checked: { ms: number | null } | null } | null,
): string {
  const done = recorded ? tx("Copied, checked and tested") : tx("Copied and checked");
  if (live?.played?.madeMs == null || live.checked?.ms == null) return done;
  const seconds = Math.round((live.played.madeMs + live.checked.ms) / 1000);
  if (seconds <= 1) return tx`${done} in about a second`;
  return tx`${done} in ${seconds} seconds`;
}

/** "3 scenes", "1 script": a count of the game's files. */
function countOf(tx: ReturnType<typeof useTx>, n: number, what: SceneWord | "script" | "picture"): string {
  // The studio's words for the same counts, so the catalog keeps one entry each.
  const [count, scripts] = [n, n];
  if (what === "scene") return n === 1 ? tx("1 scene") : tx`${count} scenes`;
  if (what === "room") return n === 1 ? tx("1 room") : tx`${n} rooms`;
  if (what === "level") return n === 1 ? tx("1 level") : tx`${n} levels`;
  if (what === "script") return n === 1 ? tx("1 script") : tx`${scripts} scripts`;
  return n === 1 ? tx("1 picture") : tx`${n} pictures`;
}

/** The game's keys by action, as its project names them, in the order it lists them. */
export function groupKeys(bindings: readonly EngineKeyBinding[]): { action: string; names: string[] }[] {
  const groups: { action: string; names: string[] }[] = [];
  for (const binding of bindings) {
    if (binding.player !== 0) continue;
    const names = [binding.negative, binding.positive, binding.key].filter(
      (name): name is string => !!name && !name.startsWith("Mouse") && !name.startsWith("Pad"),
    );
    if (!names.length) continue;
    const group = groups.find((g) => g.action === binding.action);
    if (group) group.names.push(...names.filter((name) => !group.names.includes(name)));
    else groups.push({ action: binding.action, names: [...new Set(names)] });
  }
  return groups;
}

/** A key's name as its cap shows it: the arrows as arrows. */
function capOf(name: string): string {
  return { Left: "←", Right: "→", Up: "↑", Down: "↓" }[name] ?? name;
}

/** A finished game in front: what it is, playing on the stage, and the name to make it by. */
function TemplateFront({ id, noEngine }: { id: string; noEngine: boolean }) {
  const tx = useTx();
  const info = TEMPLATE_INFO[id];
  const about = useStart((s) => s.abouts[id]);
  const picture = useStart((s) => templateStill(s, id));
  const naming = useStart((s) => s.naming);
  const busy = useStart((s) => s.busy);
  // The screen's job that is this game's make, as the start model names its jobs: another job
  // (a game on the shelf opening) holds Make back but is not this game being made.
  const making = naming?.kind === "template" ? naming.template : naming?.kind;
  const name = tx(info?.name ?? id);
  const ran = useStart((s) => s.templateRuns[id]);
  const agent = useChosenAgent() ?? tx("the agent");
  const playing = usePlaying();
  const live = playing.template === id ? playing : null;
  // Playing only once the engine sends pictures; a refusal or a stop is said, never "playing".
  const stage = stageState(live);
  // It plays on the stage while it stands in front; nothing is made until it is named.
  useEffect(() => {
    if (noEngine) return;
    void executeAction("start.play", id);
    return () => void executeAction("start.play");
  }, [id, noEngine]);
  const counts = live?.played
    ? [
        countOf(tx, live.played.info.scenes?.length || 1, sceneWord(live.played.info.scenes ?? [])),
        countOf(tx, live.played.info.scripts.length, "script"),
        countOf(tx, live.played.pictures, "picture"),
      ]
    : [];
  const keys = groupKeys(live?.keys?.keys ?? []);
  const recorded = live?.played?.runSteps ?? ran ?? null;
  return (
    <>
      <div className={styles.meta} data-part="meta">
        <div className={styles.name} data-part="name">
          {name}
        </div>
        <div className={styles.at} data-part="at" style={{ whiteSpace: "normal" }}>
          {[info ? tx(info.kind) : (about ?? ""), ...counts].filter(Boolean).join(" · ")}
        </div>
        {info && (
          <p className={styles.about} data-part="about">
            {tx(info.about)}
          </p>
        )}
        {keys.length ? (
          <div className={styles.kv} data-part="kv">
            <span>{tx("Keys")}</span>
            <span className={styles.keys}>
              {keys.map((group) => (
                <span key={group.action} className={styles.unit}>
                  {group.names.map((key) => (
                    <span key={key} className={kit.kbd}>
                      {capOf(key)}
                    </span>
                  ))}
                  <i>{group.action}</i>
                </span>
              ))}
              {live?.keys?.pointer ? <span className={styles.unit}>{tx("the pointer aims")}</span> : null}
            </span>
          </div>
        ) : null}
        <div className={styles.kv} data-part="kv">
          <span>{tx("Its test")}</span>
          <span>
            {recorded ? (
              <>
                <span className={kit.mn}>{steps(recorded)}</span> {tx("steps, recorded")}
                {live?.checked?.test ? (live.checked.test.passed ? tx("; it passes") : tx("; it fails")) : null}
              </>
            ) : (
              tx("none yet: it records no run")
            )}
          </span>
        </div>
        <span className={styles.gap} />
        {naming && naming.template === id && (
          <>
            <div className={styles.kv} data-part="kv">
              <span>{tx("Name")}</span>
              <span className={styles.field}>
                <input
                  value={naming.name}
                  spellCheck={false}
                  aria-label={tx("The new game's name")}
                  onChange={(e) => void executeAction("start.nameGame", e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void executeAction("start.createNamed");
                  }}
                />
              </span>
            </div>
            <div className={`${kit.mn} ${styles.dir}`}>{tildify(namingPath(naming), useStart.getState().home)}</div>
            <div className={styles.made} role={naming.problem ? "alert" : undefined}>
              {naming.problem ?? (busy === making ? tx("The engine is making it…") : makeLine(tx, recorded, live))}
            </div>
            <div className={styles.go} data-part="go">
              <button
                type="button"
                className={`${kit.btn} ${kit.forward} ${styles.pri}`}
                disabled={!!busy || noEngine || !!naming.problem}
                onClick={() => void executeAction("start.createNamed")}
              >
                {naming.kind === "prompt" ? tx`Make it with ${agent}` : tx("Make it and play")}
                <span className={kit.kbd}>⏎</span>
              </button>
            </div>
          </>
        )}
      </div>
      <div
        className={styles.stage}
        data-part="stage"
        data-playing={stage === "playing" ? true : undefined}
        data-stage={stage}
        data-keys={live?.keyboard || undefined}
        tabIndex={0}
        role="application"
        aria-label={
          stage === "playing"
            ? tx`${name}, playing`
            : stage === "stopped"
              ? tx`${name}, not playing`
              : tx`${name}, starting`
        }
        data-testid="start-play"
        onClick={(e) => {
          e.currentTarget.focus();
          setKeyboard(true);
        }}
        onBlur={() => setKeyboard(false)}
        onKeyDown={(e) => {
          if (!live?.keyboard) return;
          e.preventDefault();
          if (e.key === "Escape") setKeyboard(false);
          else keyChanged(e.code, true);
        }}
        onKeyUp={(e) => live?.keyboard && keyChanged(e.code, false)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          pointerMoved({ x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
        }}
        onPointerDown={(e) => pointerPressed(e.button, true)}
        onPointerUp={(e) => pointerPressed(e.button, false)}
      >
        <Picture url={live?.url ?? picture ?? null} pixels={live?.pixels} />
      </div>
      {/* Under the picture, never over the game's own score: what plays, and how to play it. */}
      <div className={styles.caption} data-part="caption" data-testid="start-caption">
        <b className={kit.b}>{name}</b>
        {stage === "stopped" ? (
          <StageSays said={live?.problem} />
        ) : (
          <span className={kit.q}>{tx("plays here; nothing is made yet")}</span>
        )}
        <span className={kit.grow} />
        {keys.length && !live?.keyboard ? <span className={kit.q}>{tx("Press the picture to play it")}</span> : null}
        {keys.length && live?.keyboard ? (
          <>
            <span className={styles.keys}>
              {keys.map((group) => (
                <span key={group.action} className={styles.unit}>
                  {group.names.map((key) => (
                    <span key={key} className={kit.kbd}>
                      {capOf(key)}
                    </span>
                  ))}
                  <i>{group.action}</i>
                </span>
              ))}
              {live?.keys?.pointer ? (
                <span className={styles.unit}>
                  <i className={styles.alone}>{tx("the pointer aims")}</i>
                </span>
              ) : null}
            </span>
            <span className={kit.q}>{tx("the keys are the game's")}</span>
            <span className={kit.kbd}>Esc</span>
            <span className={kit.q}>{tx("gives them back")}</span>
          </>
        ) : null}
      </div>
    </>
  );
}
