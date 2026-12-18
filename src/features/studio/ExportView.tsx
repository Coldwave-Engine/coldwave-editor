/**
 * Where the game goes, in the title bar: the target (this computer or the web) with Play in
 * a window and Play in the browser, and Export with its two targets. And the export itself,
 * shown in place of the game: the checks that ran before it left, what the engine wrote and
 * how big it is, in the engine's own counts, and what is not there yet.
 */
import clsx from "clsx";
import { useEffect, useState } from "react";
import { homeDir } from "@tauri-apps/api/path";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { shortcutLabel } from "@/platform/keymap";
import { showContextMenu, T } from "@/ui";
import { currentEngineSettings, engineRevision } from "@/platform/engineSettings";
import type { EngineCosts, EngineExportGroup, EngineTest } from "@/platform/ipc";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useStudio } from "./store";
import { Words } from "./Words";
import { useGameTest } from "./gameTest";
import { colorToHex, hexToColor, projectFolder } from "./model";
import {
  exporting,
  noteText,
  OTHER_ENGINE,
  placeOf,
  refreshPage,
  setPage,
  size,
  useShip,
  type ExportRun,
  type Target,
} from "./ship";
import { useExportedPage } from "./ExportPage";
import { DesktopSections, usePlayerName } from "./ExportDesktop";
import { NotThereYet } from "./ExportNotYet";
import { Field, PageText, Section, TheFolder, under } from "./ExportFields";
import { recordedCount } from "./testRecorded";
import { Last } from "./Thread";
import { Check, Sign } from "./ExportCheck";
import { FusionCheck, useFusionCounted } from "./FusionCheck";
import { refusalOf } from "./fusion";
import styles from "./ExportView.module.css";

const TARGET_NAME: Record<Target, string> = { desktop: "This computer", web: "The web" };

/** The engine's sentence, capitalised, its names (between backticks) in the values' face. */
function Prose({ text }: { text: string }) {
  return <Words text={text.charAt(0).toUpperCase() + text.slice(1)} />;
}

/**
 * A check's time, as the checks show it: "0.31 s", or "38 ms" under a tenth of a second. The
 * engine's own time when it says (`took_ms`), else the one measured here, else none.
 */
function took(ms: number | null | undefined): string | null {
  return ms == null ? null : ms < 100 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

/** A count as a person reads it: digits in groups, "3,509". */
const grouped = (n: number) => n.toLocaleString("en-US");

/**
 * What a passing test played back, from the engine's line ("3509 steps to run checksum …,
 * 3 shots the same"): its steps and its pictures, without the checksum. Nothing when the
 * line says neither.
 */
function playedBack(line: string, tx: ReturnType<typeof useTx>): string | null {
  const steps = /(\d+) steps?\b/.exec(line)?.[1];
  const shots = /(\d+) shots? the same/.exec(line)?.[1];
  const count = shots === undefined ? "" : grouped(+shots);
  const pictures =
    shots === undefined ? null : shots === "1" ? tx("the picture matches") : tx`the ${count} pictures match`;
  if (steps === undefined) return pictures && `${pictures.charAt(0).toUpperCase()}${pictures.slice(1)}.`;
  const recorded = grouped(+steps);
  const played =
    steps === "1"
      ? tx("The 1 recorded step plays back the same")
      : tx`The ${recorded} recorded steps play back the same`;
  return pictures ? tx`${played}, and ${pictures}.` : `${played}.`;
}

/** The game's own test, as the Test button answers it: the one the export runs first. */
function TestCheck() {
  const tx = useTx();
  const { running, result, failure } = useGameTest();
  const measured = useShip((s) => s.testTook);
  if (failure)
    return (
      <Check state="fail" title={tx("Not tested")}>
        <Prose text={failure} />
      </Check>
    );
  if (!result)
    return (
      <Check state="wait" title={running ? tx("Testing the game…") : tx("Tests")}>
        <T>The game's own test: its recorded input played, its pictures compared.</T>
      </Check>
    );
  const time = took(result.tookMs ?? measured);
  // A file with no recording played nothing: it is in no count, and nothing played is no pass.
  const { played, passing } = recordedCount(result);
  if (played === 0)
    return (
      <Check state="warn" title={tx("No run recorded yet")} small={time}>
        <T>The game has no recorded run, so its test plays nothing. Record one with Record this run.</T>
      </Check>
    );
  const counted = result.passed ? passing : result.failed;
  const runs = `${tx`${counted} of ${played}`}. `;
  const replayed = result.passed ? playedBack(result.line, tx) : null;
  return (
    <Check
      state={result.passed ? "pass" : "fail"}
      title={result.passed ? tx("Tests pass") : tx("Tests fail")}
      small={time}
    >
      {runs}
      {replayed ?? <Prose text={result.line} />}
    </Check>
  );
}

/**
 * What the engine's check read, from its own count of the game's files: the project file,
 * the other scenes and the scripts. Nothing when the engine does not count them.
 */
function readByCheck(costs: EngineCosts | null, tx: ReturnType<typeof useTx>): string | null {
  if (!costs) return null;
  const files = (kind: string) => costs.files.filter((f) => f.kind === kind);
  const file = projectName();
  const project = files("scenes").some((f) => f.path === file);
  const count = files("scenes").length - (project ? 1 : 0);
  const scripts = files("scripts").length;
  const scenesRead = count === 1 ? tx("1 scene") : tx`${count} scenes`;
  const scriptsRead = scripts === 1 ? tx("1 script") : tx`${scripts} scripts`;
  return project && file
    ? tx`${file}, ${scenesRead} and ${scriptsRead} were read. Nothing in them is wrong.`
    : tx`${scenesRead} and ${scriptsRead} were read. Nothing in them is wrong.`;
}

/** The game's project file, as the engine names it in its counts: its name in the game's folder. */
function projectName(): string | null {
  return useStudio.getState().project?.split(/[\\/]/).pop() ?? null;
}

function ProblemsCheck() {
  const tx = useTx();
  const check = useStudio((s) => s.check);
  const errors = check.filter((p) => p.error);
  const warnings = check.length - errors.length;
  const costs = useShip((s) => s.costs);
  const read = readByCheck(costs, tx);
  if (errors.length === 0)
    return (
      <Check
        state="pass"
        title={tx("No problems")}
        small={warnings === 0 ? took(costs?.tookMs) : warnings === 1 ? tx("1 warning") : tx`${warnings} warnings`}
      >
        {read ?? <T>The engine's check of the game's files finds nothing wrong.</T>}
      </Check>
    );
  const first = errors[0]!;
  // A line Fusion refuses is said in Fusion's words, at its place: its own check lists them all.
  const refused = refusalOf(first.message);
  const place = `${first.file?.split(/[\\/]/).pop() ?? ""}:${(first.line ?? 0) + 1}`;
  return (
    <Check state="fail" title={errors.length === 1 ? tx("1 problem") : tx`${errors.length} problems`}>
      <Prose
        text={
          refused
            ? tx`${refused.what} is not in Fusion (${place}).`
            : first.code
              ? `${first.code}: ${first.message}`
              : first.message
        }
      />{" "}
      <button type="button" className={styles.link} onClick={() => void executeAction("studio.showProblems")}>
        <T>Show them</T>
      </button>
    </Check>
  );
}

/** The files the export copies, as the engine counts them; nothing when it does not count them. */
function AssetsCheck() {
  const tx = useTx();
  const costs = useShip((s) => s.costs);
  if (!costs) return null;
  const count = costs.files.length;
  return (
    <Check state="pass" title={tx("Every asset found")}>
      {count === 1
        ? tx("The one file the export copies is in the game's folder.")
        : tx`The ${count} files the export copies are in the game's folder.`}
    </Check>
  );
}

/** The engine's build as the checks and the dock name it: "r93". */
function shortRevision(version: string | null | undefined): string | null {
  const revision = engineRevision(version);
  return revision?.match(/\br\d+\b/)?.[0] ?? revision;
}

function EngineCheck({ run }: { run: ExportRun | undefined }) {
  const tx = useTx();
  const revision = shortRevision(useStudio((s) => s.engine?.version));
  const result = run?.result;
  const refusal = result?.end.refusal;
  if (refusal?.code === OTHER_ENGINE)
    return (
      <Check state="fail" title={tx("Another engine's players")} small={OTHER_ENGINE}>
        <Prose text={refusal.message} />
      </Check>
    );
  const taken = result?.warnings.find((w) => w.code === OTHER_ENGINE);
  if (result?.exported && taken)
    return (
      <Check state="warn" title={tx("Another engine's players, as you said")} small={OTHER_ENGINE}>
        <Prose text={taken.message} />
      </Check>
    );
  return (
    <Check state={result?.exported ? "pass" : "wait"} title={tx("The same engine")} small={revision}>
      <T>The player is the engine that ran the tests. If it were not, export would refuse.</T>
    </Check>
  );
}

/** The id the engine says saves are kept under, from its W0452 warning. */
const savedUnder = (message: string) => /under "([^"]+)"/.exec(message)?.[1] ?? null;

/** Why saves need an id, in two short sentences when the engine names the id it keeps them under. */
function SavesSaid({ message }: { message: string }) {
  const tx = useTx();
  const id = savedUnder(message);
  return id ? <>{tx`The game saves and names no id, so saves are kept under "${id}".`}</> : <Prose text={message} />;
}

/** What the export warned of, other than the engine: the id saves are kept under, and any other. */
function WarningChecks({ run }: { run: ExportRun | undefined }) {
  const tx = useTx();
  const warnings = run?.result?.warnings.filter((w) => w.code !== OTHER_ENGINE) ?? [];
  return (
    <>
      {warnings.map((warning, i) =>
        warning.code === "W0452" ? (
          <Check key={i} state="warn" title={tx("Saves need an id")} small={projectName() ?? "game.toml"}>
            <SavesSaid message={warning.message} />{" "}
            <button
              type="button"
              className={styles.link}
              onClick={() => void executeAction("studio.export.projectFile")}
            >
              <T>Write an id</T>
            </button>
          </Check>
        ) : (
          <Check key={i} state="warn" title={tx("The engine warns")} small={warning.code}>
            <Prose text={warning.message} />
          </Check>
        ),
      )}
    </>
  );
}

/**
 * The left column while the export is shown, in the place of the game's things: the checks
 * that run before an export leaves, and what is not there yet.
 */
export function ExportChecks() {
  const tx = useTx();
  const run = useShip((s) => s.exports[s.target]);
  const test = useGameTest((s) => s.result);
  const costs = useShip((s) => s.costs);
  const fusion = useFusionCounted(useShip((s) => s.target));
  const errors = useStudio((s) => s.check.filter((p) => p.error).length);
  const shown = 2 + (costs ? 1 : 0) + 1 + fusion.shown;
  const passed =
    (test?.passed ? 1 : 0) + (errors === 0 ? 1 : 0) + (costs ? 1 : 0) + (run?.result?.exported ? 1 : 0) + fusion.passed;
  return (
    <div className={styles.side} role="region" aria-label={tx("Before it leaves")}>
      <div className={kit.head}>
        <span className={kit.title}>
          <T>Before it leaves</T>
        </span>
        <span className={kit.grow} />
        <span className={kit.count}>{tx`${passed} of ${shown}`}</span>
        <button
          type="button"
          className={kit.ib}
          title={tx("Check again")}
          aria-label={tx("Check again")}
          onClick={() => void executeAction("studio.export.check")}
        >
          <Icon name="reset" small />
        </button>
      </div>
      <div role="list">
        <TestCheck />
        <ProblemsCheck />
        <FusionCheck />
        <AssetsCheck />
        <EngineCheck run={run} />
        <WarningChecks run={run} />
      </div>
      <p className={styles.note}>
        <T>Export runs these every time. A game that fails one is not exported unless you say so.</T>
      </p>
      <NotThereYet />
    </div>
  );
}

/**
 * The picture while the export is shown: for the web, the exported page itself, served by the
 * engine as it was written and running here; for this computer, the game's own picture, since
 * the exported program runs in a window of its own.
 */
function ExportStage({ target, run }: { target: Target; run: ExportRun | undefined }) {
  const tx = useTx();
  const browser = useShip((s) => s.browser);
  const player = useShip((s) => s.player);
  const result = run?.result?.exported ? run.result : null;
  const served = target === "web" && browser?.exported && browser.url ? browser.url : null;
  const exported = useExportedPage(served, target === "web" ? (result?.folder ?? null) : null);
  const gpu = result?.groups.find((g) => g.files.some((f) => f.path.startsWith("gpu/")));
  // Why the game last did not open or export for this target, calmly, where the export is.
  const refused = useShip((s) => (s.refused && s.refused.web === (target === "web") ? s.refused : null));
  return (
    <div className={styles.stage} data-testid="studio-export-stage">
      {refused && (
        <p className={styles.stageEmpty} role="status" data-testid="studio-export-refused">
          <b>{refused.title}</b> {refused.said}
        </p>
      )}
      {served ? (
        exported.page
      ) : (
        <p className={styles.stageEmpty}>
          {target === "web" ? (
            result ? (
              <T>Starting the exported page…</T>
            ) : (
              <T>The exported page runs here once the game is exported for the web.</T>
            )
          ) : result ? (
            player ? (
              <T>The exported program is running in its own window.</T>
            ) : (
              <T>The exported program runs in its own window: Play it in its own window.</T>
            )
          ) : (
            <T>Export the game for this computer to start its program from the folder.</T>
          )}
        </p>
      )}
      <div className={clsx(kit.tag, styles.tagTop)}>
        <b>{tx(TARGET_NAME[target])}</b>
        <span className={styles.tagQuiet}>
          {target === "web" ? <T>the exported page, running here</T> : <T>the exported program</T>}
        </span>
      </div>
      {target === "web" && (
        <div className={clsx(kit.tag, styles.tagSecond)}>
          <T>Play in a browser, in the Web menu, uses the engine's dev server, not this export</T>
        </div>
      )}
      {exported.controls}
      {served && (
        <div className={clsx(kit.tag, styles.tagBottomLeft)}>
          {/* The address is a link, as the frame draws it: pressed, the page opens in the browser. */}
          <button type="button" className={styles.link} onClick={() => void executeAction("studio.export.play")}>
            {served}
          </button>
          <span className={styles.tagQuiet}>
            <T>served from this computer while the editor is open</T>
          </span>
        </div>
      )}
      {target === "desktop" && result?.player && (
        <div className={clsx(kit.tag, styles.tagBottomLeft)}>
          <span className={styles.mono}>{result.player.split(/[\\/]/).pop()}</span>
          <span className={styles.tagQuiet}>
            <T>started from its folder, beside the game's files</T>
          </span>
        </div>
      )}
      {result && (
        <div className={clsx(kit.tag, styles.tagBottomRight, styles.mono)}>
          {target === "web" && gpu
            ? tx`the WebGPU player · ${size(gpu.gzip ?? gpu.bytes)}`
            : result.groups[0]
              ? size(result.groups[0].bytes)
              : null}
        </div>
      )}
    </div>
  );
}

/** The person's home folder, once the system says it: paths under it are written from `~`. */
function useHome(): string | null {
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void homeDir()
      .then((dir) => current && setHome(dir))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  return home;
}

/** A path under the home folder from `~`, as a person writes it; any other as it is. */
function tildify(path: string, home: string | null): string {
  const base = home?.replace(/[\\/]+$/, "");
  if (!base || !path.startsWith(base)) return path;
  const rest = path.slice(base.length);
  return rest === "" || /^[\\/]/.test(rest) ? `~${rest}` : path;
}

/**
 * Where the test told of first goes another way, as the engine answers it: a step, or the
 * stretch between two checkpoints when it names no single step; nothing when it names neither.
 */
export function failedAt(test: EngineTest): { step: number } | { from: number; to: number } | null {
  if (test.step !== null) return { step: test.step };
  return test.stretch ? { from: test.stretch.from, to: test.stretch.to } : null;
}

/**
 * Why a failing test held the export, in the words the home card says a failing game in:
 * "the test fails at step 131" for one recorded run, "1 of 4 tests fails at step 131" or
 * "3 of 4 tests fail, the first between step 0 and step 256" for more; where it goes another
 * way left out when the engine names neither a step nor a stretch.
 */
export function heldByTests(test: EngineTest, tx: ReturnType<typeof useTx>): string {
  const { failed, runs } = test;
  const at = failedAt(test);
  // "at step 131" is the catalog's one entry of that shape (its placeholder is named `last` there).
  const last = at && "step" in at ? at.step : null;
  const place = !at
    ? null
    : last !== null
      ? tx`at step ${last}`
      : "from" in at
        ? tx`between step ${at.from} and step ${at.to}`
        : null;
  if (runs === 1) return place ? tx`Not exported: the test fails ${place}` : tx("Not exported: the test fails");
  if (failed === 1)
    return place ? tx`Not exported: 1 of ${runs} tests fails ${place}` : tx`Not exported: 1 of ${runs} tests fails`;
  return place
    ? tx`Not exported: ${failed} of ${runs} tests fail, the first ${place}`
    : tx`Not exported: ${failed} of ${runs} tests fail`;
}

/** How the last export of the target went, in one row, and what to do next. */
function ResultBar({ target, run }: { target: Target; run: ExportRun | undefined }) {
  const tx = useTx();
  const playing = useShip((s) => (target === "web" ? s.browser !== null && !s.browser.exported : s.player));
  const home = useHome();
  const key = shortcutLabel("studio.export");
  const again = (
    <button type="button" className={clsx(kit.btn, kit.quiet)} onClick={() => void executeAction("studio.export")}>
      <T>Export again</T>
      {key && <kbd className={kit.kbd}>{key}</kbd>}
    </button>
  );
  if (!run)
    return (
      <div className={styles.result} data-phase="none">
        <span className={styles.status}>
          {target === "web" ? <T>Not exported for the web yet.</T> : <T>Not exported for this computer yet.</T>}
        </span>
        <span className={kit.grow} />
        <button
          type="button"
          className={clsx(kit.btn, kit.forward)}
          onClick={() => void executeAction("studio.export")}
        >
          {target === "web" ? <T>Export for the web</T> : <T>Export for this computer</T>}
        </button>
      </div>
    );
  const time = run.took === null ? null : run.took < 100 ? `${run.took} ms` : `${(run.took / 1000).toFixed(1)} s`;
  if (exporting(run))
    return (
      <div className={styles.result} data-phase={run.phase}>
        <span className={styles.status}>
          {run.phase === "testing"
            ? tx("Testing the game before it leaves…")
            : run.folder
              ? tx`Exporting into ${placeOf(run.folder)}…`
              : tx("Exporting…")}
        </span>
        <span className={kit.grow} />
        <button
          type="button"
          className={clsx(kit.btn, kit.quiet)}
          onClick={() => void executeAction("studio.export.stop")}
        >
          <T>Stop</T>
        </button>
      </div>
    );
  if (run.phase === "exported" && run.result)
    return (
      <div className={styles.result} data-phase="exported">
        <span className={styles.outcome}>
          <span className={styles.done}>
            <Sign name="pass" small />
            <T>Exported to</T>
          </span>
          <button type="button" className={styles.path} onClick={() => void executeAction("studio.export.folder")}>
            {tildify(run.result.folder, home)}
          </button>
          {time && <span className={styles.took}>{time}</span>}
        </span>
        {again}
        <button
          type="button"
          className={clsx(kit.btn, kit.quiet)}
          onClick={() => void executeAction("studio.export.folder")}
        >
          <Sign name="folder" small />
          <T>Open the folder</T>
        </button>
        {/* The exported program in its own window: while it plays, closed from here as it was started. */}
        {target === "desktop" && playing ? (
          <button
            type="button"
            className={clsx(kit.btn, kit.quiet)}
            onClick={() => void executeAction("studio.export.playStop")}
          >
            <T>Close its window</T>
          </button>
        ) : (
          (target === "web" || run.result.player) && (
            <button
              type="button"
              className={clsx(kit.btn, kit.forward)}
              onClick={() => void executeAction("studio.export.play")}
            >
              {target === "web" ? <T>Open in the browser</T> : <T>Play it in its own window</T>}
            </button>
          )
        )}
      </div>
    );
  // Held at a check, refused by the engine, or stopped.
  const refusal = run.result?.end.refusal ?? null;
  const said = refusal ? noteText(refusal) : run.error;
  const why =
    run.phase === "stopped"
      ? tx("Stopped. Nothing more was written.")
      : run.phase === "held"
        ? run.untested
          ? tx("Not exported: the game could not be tested.")
          : run.tested && !run.tested.passed
            ? heldByTests(run.tested, tx)
            : tx("Not exported: the game has problems.")
        : refusal?.code === OTHER_ENGINE
          ? tx("Not exported: its players would be another engine's.")
          : tx("Not exported.");
  const anyway = run.phase === "held" || refusal?.code === OTHER_ENGINE;
  // Only the run the editor plays can be gone to; another recording is another game here.
  const at = run.tested?.own ? failedAt(run.tested) : null;
  return (
    <>
      <div className={styles.result} data-phase={run.phase}>
        <span className={styles.state} role="alert">
          {run.phase !== "stopped" && <Sign name="fail" small />}
          {why}
        </span>
        <span className={kit.grow} />
        {anyway ? (
          <button
            type="button"
            className={clsx(kit.btn, kit.quiet)}
            onClick={() => void executeAction("studio.export.anyway")}
          >
            {refusal?.code === OTHER_ENGINE ? <T>Export with those players</T> : <T>Export anyway</T>}
          </button>
        ) : (
          again
        )}
        {/* Held by a failing test: back to the game where the run it tells of goes another way
            (a step, or a stretch's start), or, where it names neither, the tests themselves.
            A row never offers a press that goes nowhere. */}
        {run.phase === "held" &&
          run.tested &&
          !run.tested.passed &&
          (at !== null ? (
            <button
              type="button"
              className={clsx(kit.btn, kit.quiet)}
              onClick={() => void executeAction("studio.export.view").then(() => executeAction("studio.test.goToStep"))}
            >
              <T>Go there</T>
            </button>
          ) : (
            <button
              type="button"
              className={clsx(kit.btn, kit.quiet)}
              onClick={() => void executeAction("studio.export.view").then(() => executeAction("studio.tests.show"))}
            >
              <T>Open the tests</T>
            </button>
          ))}
      </div>
      {/* The engine's words, under the row, unless the check of the engine says them already. */}
      {run.phase === "refused" && said && refusal?.code !== OTHER_ENGINE && (
        <p className={styles.engineSaid}>
          <Prose text={said} />
        </p>
      )}
    </>
  );
}

/** When an export was made, as a person says it: just now, today at 4:25, yesterday at 18:44. */
function when(at: number, tx: ReturnType<typeof useTx>): string {
  const ago = Date.now() - at;
  if (ago < 60_000) return tx("just now");
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((day(new Date()) - day(new Date(at))) / 86_400_000);
  return days === 0 ? tx`today ${time}` : days === 1 ? tx`yesterday ${time}` : new Date(at).toLocaleString();
}

/** One target: what its export holds, in the engine's counts, or that there is none yet. */
function TargetCard({ target }: { target: Target }) {
  const tx = useTx();
  const chosen = useShip((s) => s.target === target);
  const run = useShip((s) => s.exports[target]);
  const slim = useShip((s) => s.choices[target].slim);
  const changedAt = useShip((s) => s.changedAt);
  const result = run?.result?.exported ? run.result : null;
  const groups = result?.groups ?? [];
  const gpu = groups.find((g) => g.files.some((f) => f.path.startsWith("gpu/")));
  const headline = !result
    ? null
    : target === "desktop" && groups[0]
      ? size(groups[0].bytes)
      : gpu
        ? tx`${size(gpu.gzip ?? gpu.bytes)} to download`
        : null;
  const made = run ? run.started + (run.took ?? 0) : 0;
  const ago = when(made, tx);
  const old = result !== null && changedAt > made;
  const files = groups[0]?.files.length ?? 0;
  const player = usePlayerName(
    target === "desktop" ? groups[0]?.files.find((f) => !f.path.includes("/"))?.path : undefined,
  );
  return (
    <div
      className={styles.card}
      role="button"
      tabIndex={0}
      aria-pressed={chosen}
      aria-label={tx(TARGET_NAME[target])}
      data-testid={`studio-export-${target}`}
      onClick={() => void executeAction("studio.target", target)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void executeAction("studio.target", target);
        }
      }}
    >
      <div className={styles.cardHead}>
        <Sign name={target} />
        <b>{tx(TARGET_NAME[target])}</b>
        <span className={styles.cardWhat}>
          {target === "web" ? <T>a folder any host serves</T> : <T>a folder to send</T>}
        </span>
        {headline && <span className={styles.cardSize}>{headline}</span>}
      </div>
      <p className={styles.cardText}>
        {target === "web" ? (
          <T>A page, your game's files and two players; a browser takes one.</T>
        ) : (
          // Named as the engine names it, as the frame says it ("The player, named ballast, …").
          <>
            {player
              ? tx`The player, named ${player}, with your game's files beside it.`
              : tx("The player, named after the game, with your game's files beside it.")}
          </>
        )}
        {/* True while the ready players are copied; with the players built here it is not said. */}
        {!slim && " "}
        {!slim &&
          (target === "web" ? (
            <T>Nothing is built.</T>
          ) : (
            <T>Nothing is built: a ready player and your game's files.</T>
          ))}
      </p>
      {result ? (
        target === "web" ? (
          <WebFiles groups={groups} />
        ) : (
          <DesktopFiles group={groups[0]} built={run?.choices.slim ?? false} />
        )
      ) : (
        <p className={styles.cardEmpty}>{run && exporting(run) ? <T>Exporting…</T> : <T>Not exported yet.</T>}</p>
      )}
      {result && run && (
        <div className={styles.cardFoot} data-old={old || undefined}>
          {old ? <Sign name="warn" small /> : <Icon name="check" small />}
          <span>{old ? tx`Exported ${ago}. The game has changed.` : tx`Exported ${ago}, with the game as it is`}</span>
          <span className={kit.grow} />
          {old ? (
            <button
              type="button"
              className={styles.link}
              onClick={(e) => {
                // The card picks its target on a press; this press is the export's.
                e.stopPropagation();
                void executeAction("studio.export", target);
              }}
            >
              <T>Export it again</T>
            </button>
          ) : (
            <span className={styles.mono}>{files === 1 ? tx("1 file") : tx`${files} files`}</span>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ cells, sum, head }: { cells: (string | null)[]; sum?: boolean; head?: boolean }) {
  return (
    <div className={clsx(styles.row, sum && styles.sum, head && styles.rowHead)} role="row">
      {cells.map((cell, i) => (
        <span key={i} role={head ? "columnheader" : "cell"}>
          {cell}
        </span>
      ))}
    </div>
  );
}

/** A group of the game's files as one row: the first's name, and how many more. */
function named(files: { path: string }[]): string {
  if (!files.length) return "";
  return files.length === 1 ? files[0]!.path : `${files[0]!.path} +${files.length - 1}`;
}

export function DesktopFiles({ group, built }: { group: EngineExportGroup | undefined; built: boolean }) {
  const tx = useTx();
  if (!group) return null;
  const player = group.files.find((f) => !f.path.includes("/"));
  const count = group.files.length;
  const project = under(group, (p) => p === "game/game.toml");
  const scenes = under(group, (p) => p.startsWith("game/") && p.endsWith(".toml") && p !== "game/game.toml");
  const scripts = under(group, (p) => p.startsWith("game/") && p.endsWith(".luau"));
  // The engine may pack the game's files into one (`game/game.pack`): named for what it is.
  const pack = under(group, (p) => p === "game/game.pack");
  const rest = under(
    group,
    (p) => p.startsWith("game/") && p !== "game/game.pack" && !p.endsWith(".toml") && !p.endsWith(".luau"),
  );
  const folders = [...new Set(rest.files.map((f) => f.path.split("/")[1]))].join(" ");
  const restCount = rest.files.length;
  return (
    <div className={clsx(styles.files, styles.desktopFiles)} role="table" aria-label={tx("What was written")}>
      {/* Ready-made unless this export built its player here. */}
      {player && (
        <Row cells={[player.path, built ? tx("the player") : tx("the player, ready-made"), size(player.bytes)]} />
      )}
      {project.files.length > 0 && <Row cells={["game/game.toml", tx("the project"), size(project.bytes)]} />}
      {scenes.files.length > 0 && (
        <Row cells={[named(scenes.files), tx("the scenes, as written"), size(scenes.bytes)]} />
      )}
      {scripts.files.length > 0 && (
        <Row cells={[named(scripts.files), tx("the scripts, as written"), size(scripts.bytes)]} />
      )}
      {pack.files.length > 0 && (
        <Row cells={["game/game.pack", tx("the game, packed in one file"), size(pack.bytes)]} />
      )}
      {rest.files.length > 0 && (
        <Row
          cells={[
            `game/${folders}`,
            restCount === 1 ? tx("1 file, as it is") : tx`${restCount} files, as they are`,
            size(rest.bytes),
          ]}
        />
      )}
      <Row sum cells={[tx("the folder"), count === 1 ? tx("1 file") : tx`${count} files`, size(group.bytes)]} />
    </div>
  );
}

function WebFiles({ groups }: { groups: EngineExportGroup[] }) {
  const tx = useTx();
  const gpu = groups.find((g) => g.files.some((f) => f.path.startsWith("gpu/")));
  const gl = groups.find((g) => g.files.some((f) => f.path.startsWith("gl/")));
  const page = groups[0]?.files.find((f) => f.path === "index.html");
  const game = under(groups[0], (p) => p.startsWith("game/"));
  const row = (path: string, what: string, part: { bytes: number; gzip: number }) => (
    <Row key={path} cells={[path, what, size(part.bytes), size(part.gzip)]} />
  );
  return (
    <div className={clsx(styles.files, styles.webFiles)} role="table" aria-label={tx("What was written")}>
      <Row head cells={["", "", tx("written"), tx("gzipped")]} />
      {page && row("index.html", tx("the page, with its loader"), { bytes: page.bytes, gzip: page.gzip ?? 0 })}
      {gpu &&
        row(
          "gpu/",
          tx("the WebGPU player"),
          under(gpu, (p) => p.startsWith("gpu/")),
        )}
      {gl &&
        row(
          "gl/",
          tx("the player for older browsers"),
          under(gl, (p) => p.startsWith("gl/")),
        )}
      {row("game/", tx("your game's files, as written"), game)}
      {gpu && (
        <Row
          sum
          cells={[
            tx("one browser"),
            tx("the page, your game, one player"),
            size(gpu.bytes),
            gpu.gzip === null ? null : size(gpu.gzip),
          ]}
        />
      )}
    </div>
  );
}

/** The export, in place of the game while it is shown: the picture, the one bar, the two targets, the dock. */
export function ExportView() {
  const tx = useTx();
  const target = useShip((s) => s.target);
  const run = useShip((s) => s.exports[s.target]);
  const revision = shortRevision(useStudio((s) => s.engine?.version));
  const tested = tx("the player is the engine that tested the game");
  const engineLine = revision ? `${tx`engine ${revision}`} · ${tested}` : tested;
  return (
    <div className={styles.view} role="region" aria-label={tx("Export")} data-testid="studio-export-view">
      <ExportStage target={target} run={run} />
      <ResultBar target={target} run={run} />
      <div className={styles.targets}>
        <TargetCard target="desktop" />
        <TargetCard target="web" />
      </div>
      <Last engineLine={engineLine} />
    </div>
  );
}

/** The engine's own options of the export, for the target picked: what its next export takes. */

/** A colour of the page: its swatch, and its six digits after "#". Left out, the engine's own, shown faint. */
function PageColour({
  label,
  field,
  value,
  fallback,
}: {
  label: string;
  field: "background" | "accent";
  value: number | null;
  fallback: number;
}) {
  const tx = useTx();
  const hex = colorToHex(value ?? fallback);
  // The engine's own colour is a value like any, in the field's ink; its title says whose it is.
  const whose = value === null ? tx("The engine's own colour; type to set it in game.toml") : undefined;
  return (
    <span className={styles.pageColour}>
      <input
        type="color"
        className={styles.pageSwatch}
        value={hex}
        aria-label={tx`${label} colour`}
        onChange={(e) => void setPage(field, e.currentTarget.value.slice(1))}
      />
      {/* "#" is the field's own prefix, inside its box, as X and Y are the position's. */}
      <label className={clsx(styles.pageInput, styles.pageBox)} title={whose}>
        <span className={styles.pageHash}>#</span>
        <PageText
          key={value ?? "none"}
          label={label}
          mono
          bare
          value={hex.slice(1)}
          placeholder={hex.slice(1)}
          onSet={(digits) => {
            if (digits === null || hexToColor(digits) !== null) void setPage(field, digits);
          }}
        />
      </label>
    </span>
  );
}

/** The page a web export shows while the player downloads, as the project file's `[web]` sets it. */
function ThePage() {
  const tx = useTx();
  const page = useShip((s) => s.page);
  const project = useStudio((s) => s.project);
  // Read when shown, and for each game; the file watcher reads it again when it changes.
  useEffect(() => {
    void refreshPage();
  }, [project]);
  if (!page) return null;
  return (
    <Section title={tx("The page")}>
      <div className={styles.field}>
        <span className={styles.fieldName}>
          <T>Title</T>
        </span>
        <span className={styles.fieldValue}>
          <PageText
            key={page.title ?? ""}
            label={tx("Title")}
            value={page.title ?? ""}
            placeholder={tx("the engine's mark")}
            onSet={(title) => void setPage("title", title)}
          />
        </span>
      </div>
      <div className={styles.field}>
        <span className={styles.fieldName}>
          <T>Loader</T>
        </span>
        <span className={styles.fieldValue}>
          {/* The kit's select: the field's box, its value, the kit's chevron; a menu of the engine's two loaders. */}
          <button
            type="button"
            className={clsx(styles.pageInput, styles.pageSelect)}
            aria-label={tx("Loader")}
            aria-haspopup="menu"
            onClick={(e) => {
              const at = e.currentTarget.getBoundingClientRect();
              const none = page.loader === "none";
              showContextMenu({ x: at.left, y: at.bottom + 4 }, [
                { label: tx("The mark and real progress"), checked: !none, run: () => void setPage("loader", null) },
                { label: tx("Nothing of the engine's"), checked: none, run: () => void setPage("loader", "none") },
              ]);
            }}
          >
            <span className={styles.pageSelectValue}>
              {page.loader === "none" ? tx("Nothing of the engine's") : tx("The mark and real progress")}
            </span>
            <Icon name="cd" small />
          </button>
        </span>
      </div>
      <div className={styles.field}>
        <span className={styles.fieldName}>
          <T>Behind</T>
        </span>
        <span className={styles.fieldValue}>
          <PageColour
            label={tx("Behind")}
            field="background"
            value={page.background}
            fallback={page.windowBackground}
          />
        </span>
      </div>
      <div className={styles.field}>
        <span className={styles.fieldName}>
          <T>Accent</T>
        </span>
        <span className={styles.fieldValue}>
          <PageColour label={tx("Accent")} field="accent" value={page.accent} fallback={ENGINE_ACCENT} />
        </span>
      </div>
    </Section>
  );
}

/** The progress line's colour when the project file names none (`frost reference`, [web]). */
const ENGINE_ACCENT = 0xd3e5ee;

function Choices({ target }: { target: Target }) {
  const tx = useTx();
  const choices = useShip((s) => s.choices[target]);
  const choose = (choice: "slim" | "recording", on: boolean) =>
    void executeAction("studio.export.choice", { target, choice, on });
  return (
    <Section title={tx("Choices")}>
      <label className={styles.field}>
        <span className={styles.fieldName}>
          <T>Players</T>
        </span>
        <span className={styles.fieldValue}>
          <input type="checkbox" checked={choices.slim} onChange={(e) => choose("slim", e.currentTarget.checked)} />
          <span
            title={
              target === "web"
                ? tx("Built here: needs the engine's source, Rust and Emscripten.")
                : tx("Built here: needs the engine's source and Rust.")
            }
          >
            <T>only what the game uses</T>
          </span>
        </span>
      </label>
      <label className={styles.field}>
        <span className={styles.fieldName}>
          <T>Recording</T>
        </span>
        <span className={styles.fieldValue}>
          <input
            type="checkbox"
            checked={choices.recording}
            onChange={(e) => choose("recording", e.currentTarget.checked)}
          />
          <span title={tx("The export can then be held at a step and checked.")}>
            <T>export it too</T>
          </span>
        </span>
      </label>
    </Section>
  );
}

/**
 * The game's first picture as the engine draws it, for the head of an export that plays it
 * (the web's page): asked once for each folder written, nothing while there is none.
 */
function useGamePicture(folder: string | null): string | null {
  const project = useStudio((s) => s.project);
  const [shown, setShown] = useState<{ folder: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!folder || !project) return;
    let current = true;
    void call(commands.engineFirstPicture(currentEngineSettings().frostPath || null, projectFolder(project)))
      .then((url) => current && setShown({ folder, url }))
      .catch(() => current && setShown({ folder, url: null }));
    return () => {
      current = false;
    };
  }, [folder, project]);
  return folder && shown?.folder === folder ? shown.url : null;
}

/** The project file's table of a target's settings ([web]; [export] for this computer), as "game.toml:88". */
function useWrittenAt(target: Target): string | null {
  const project = useStudio((s) => s.project);
  const [text, setText] = useState<{ project: string; text: string } | null>(null);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void call(commands.fsReadText(project))
      .then((read) => current && setText({ project, text: read }))
      .catch(() => current && setText(null));
    return () => {
      current = false;
    };
  }, [project]);
  if (!project || text?.project !== project) return null;
  const table = target === "web" ? "[web]" : "[export]";
  const line = text.text.split(/\r?\n/).findIndex((l) => l.trim().startsWith(table));
  const name = project.split(/[\\/]/).pop()!;
  return line < 0 ? name : `${name}:${line + 1}`;
}

/**
 * The right column's top while the export is shown: the picked target as an inspector. Only
 * what the engine answers: its counts, the id the saves are kept under, and its options.
 */
export function ExportInspector() {
  const tx = useTx();
  const target = useShip((s) => s.target);
  const run = useShip((s) => s.exports[target]);
  const costs = useShip((s) => s.costs);
  const result = run?.result?.exported ? run.result : null;
  const groups = result?.groups ?? [];
  const gpu = groups.find((g) => g.files.some((f) => f.path.startsWith("gpu/")));
  const gl = groups.find((g) => g.files.some((f) => f.path.startsWith("gl/")));
  const page = gpu?.files.find((f) => f.path === "index.html");
  const game = under(gpu, (p) => p.startsWith("game/"));
  const saves = result?.warnings.find((w) => w.code === "W0452");
  const savedAs = saves && savedUnder(saves.message);
  const largest = costs?.largest[0];
  const player = result?.player?.split(/[\\/]/).pop();
  const desk = target === "desktop" ? groups[0] : undefined;
  const written = useWrittenAt(target);
  const picture = useGamePicture(target === "web" && result !== null ? result.folder : null);
  return (
    <div className={styles.inspector} role="region" aria-label={tx("The export's target")}>
      <div className={styles.inspectorHead}>
        {/* The kit's 28 px well, as a thing's head has: the page's picture in it, or the target's mark. */}
        <span className={styles.headWell}>
          {picture ? (
            <img
              className={styles.headPicture}
              src={picture}
              alt={tx("The exported page, as the game first draws it")}
            />
          ) : (
            <Sign name={target} />
          )}
        </span>
        <span className={styles.inspectorName}>
          <b>{tx(TARGET_NAME[target])}</b>
          <span className={styles.inspectorAt}>
            {[result ? placeOf(result.folder) : `export/${target}`, written].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className={kit.grow} />
        <button
          type="button"
          className={kit.ib}
          title={tx("More")}
          aria-label={tx("More")}
          aria-haspopup="menu"
          onClick={(e) => {
            const at = e.currentTarget.getBoundingClientRect();
            showContextMenu({ x: at.left, y: at.bottom + 4 }, [
              ...(result
                ? [{ kind: "action" as const, action: "studio.export.folder", label: tx("Open the folder") }]
                : []),
              { kind: "action", action: "studio.export.elsewhere", label: tx("Export to another folder…") },
              { kind: "action", action: "studio.export.projectFile", label: tx("Open the project file") },
            ]);
          }}
        >
          <Icon name="more" small />
        </button>
      </div>
      {target === "web" && <ThePage />}
      {target === "web" ? (
        <Section title={tx("A browser downloads")} value={gpu?.gzip != null ? tx`${size(gpu.gzip)} with gzip` : null}>
          {result ? (
            <>
              {page && <Field name={tx("The page")}>{size(page.gzip ?? page.bytes)}</Field>}
              {gpu && (
                <Field name={tx("A player")}>
                  {size(under(gpu, (p) => p.startsWith("gpu/")).gzip)}
                  {gl && (
                    <span className={styles.fieldQuiet}>
                      {tx`or ${size(under(gl, (p) => p.startsWith("gl/")).gzip)}, the older one`}
                    </span>
                  )}
                </Field>
              )}
              <Field name={tx("Your game")}>
                {size(game.gzip)}
                {largest && (
                  <span className={styles.fieldQuiet}>
                    {tx("most of it")} {/* The file is a link: pressed, it opens where it is read. */}
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => void executeAction("studio.assets.open", { path: largest })}
                    >
                      {largest.split("/").pop()}
                    </button>
                  </span>
                )}
              </Field>
            </>
          ) : (
            <p className={styles.costNote}>
              <T>Export for the web to see what a browser downloads.</T>
            </p>
          )}
        </Section>
      ) : (
        <DesktopSections player={player} desk={desk} />
      )}
      {target === "web" && (
        <>
          <Section title={tx("Saves")}>
            <Field name={tx("Id")}>
              {savedAs ? (
                <>
                  {/* The id in its field; pressed, the project file opens where an id is written. */}
                  <button
                    type="button"
                    className={clsx(styles.pageInput, styles.pageMono, styles.idField)}
                    title={tx("Write an id")}
                    onClick={() => void executeAction("studio.export.projectFile")}
                  >
                    {savedAs}
                  </button>
                  <span className={styles.fieldWarn}>{tx("from the folder's name")}</span>
                </>
              ) : result ? (
                <span className={styles.fieldQuiet}>{tx("as game.toml names it, or none needed")}</span>
              ) : (
                <span className={styles.fieldQuiet}>{tx("said when the game is exported")}</span>
              )}
            </Field>
          </Section>
          <TheFolder target={target} />
        </>
      )}
      <Choices target={target} />
    </div>
  );
}
