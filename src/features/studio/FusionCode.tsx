/**
 * The dock's Fusion panel: the code Fusion made of the game's C#, as the engine's inspector says
 * it (fusionCodeStore.ts). At its left the methods it compiled, script by script; in the middle the
 * script, the picked method's lines banded and its loops said at their lines; at its right that
 * method's WebAssembly, which is what a web page runs, or the machine code an export makes of it on
 * this computer. A method the C compiler took into its callers says so and names them, each a click
 * away. The caret in a method of the script in the editor picks it too. The head says which engine
 * said all of it; while the engine compiles again after a save it says so; a refused line is shown
 * as the export's check shows it, one click from the line. The engine says no line of each
 * instruction, so a method's lines stand for its whole listing.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";
import { useEditorStatus } from "@/editor/core/controller";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { call, commands, type EngineFusionCode, type EngineFusionFunction } from "@/platform/ipc";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { isRefusal, refusalOf } from "./fusion";
import {
  callersOf,
  engineShort,
  functionAt,
  groupsOf,
  linesOf,
  loopsOf,
  membersOf,
  spanText,
  type Caller,
} from "./fusionMethods";
import { pickedIn, useFusionCode } from "./fusionCodeStore";
import { ListingView, SourceView } from "./FusionCodeViews";
import { useFusion } from "./fusionStore";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";
import own from "./FusionCode.module.css";
import fus from "./Fusion.module.css";

const bytesText = (n: number) => n.toLocaleString("en-US");

/** The script's text, as saved: what the engine compiled. */
function useScriptText(file: string | null, code: EngineFusionCode | null): string | null {
  const [text, setText] = useState<{ file: string; text: string } | null>(null);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    void call(commands.fsReadText(file))
      .then((read) => alive && setText({ file, text: read }))
      .catch(() => alive && setText({ file, text: "" }));
    return () => {
      alive = false;
    };
  }, [file, code]);
  return text?.file === file ? text.text : null;
}

export function FusionCode() {
  const tx = useTx();
  const code = useFusionCode((s) => s.code);
  const asking = useFusionCode((s) => s.asking);
  const failed = useFusionCode((s) => s.failed);
  const view = useFusionCode((s) => s.view);
  const picked = useFusionCode((s) => s.picked);
  const game = useFusion((s) => s.game);
  const checking = useFusion((s) => s.checking);
  const check = useStudio((s) => s.check);
  const project = useStudio((s) => s.project);
  const fn = pickedIn(code, picked);
  const text = useScriptText(fn?.file ?? null, code);
  const members = useMemo(() => (text ? membersOf(text) : []), [text]);
  const lines = useMemo(() => (fn ? linesOf(fn, members) : []), [fn, members]);
  const loops = useMemo(() => (code && fn ? loopsOf(code, fn) : []), [code, fn]);
  // A click on a line of another method of the script picks that method.
  const pickLine = useCallback(
    (line: number) => {
      if (!code || !fn?.file) return;
      const at = functionAt(code, fn.file, members, line);
      if (at && at.method !== fn.method) void executeAction("studio.fusion.pick", { file: at.file, method: at.method });
    },
    [code, fn, members],
  );
  const folder = project ? projectFolder(project) : "";
  const name = (file: string) => relativeTo(folder, file) ?? file;
  const refusals = check.filter(isRefusal);
  const count = refusals.length;
  const compiling = asking || checking.length > 0;

  // The caret in a method of a script Fusion compiled picks that method.
  const status = useEditorStatus((s) => s.status);
  useEffect(() => {
    if (!code || !status || !/\.cs$/.test(status.path)) return;
    if (!code.functions.some((f) => f.file === status.path)) return;
    const known = status.path === fn?.file ? members : null;
    void (async () => {
      const source = known ? null : await call(commands.fsReadText(status.path)).catch(() => "");
      const at = functionAt(code, status.path, known ?? membersOf(source ?? ""), status.line);
      if (at && (at.file !== fn?.file || at.method !== fn?.method))
        void executeAction("studio.fusion.pick", { file: at.file, method: at.method });
    })();
    // Only the caret moving picks: not the list's own pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.path, status?.line, code]);

  // The method and the switch only over code: a refused line leaves none to speak of.
  const showing = code?.kind === "code" && refusals.length === 0 && !!game?.marked.length;
  const head = (
    <div className={own.head}>
      <b>{tx("Fusion")}</b>
      {showing && fn && (
        <>
          <span className={own.method} data-fusion-method={fn.method}>
            {fn.method}
          </span>
          {fn.file && (
            <span className={own.where}>{spanText(lines) ? `${name(fn.file)}:${spanText(lines)}` : name(fn.file)}</span>
          )}
          {fn.bytes !== null && (
            <span className={own.bytes} data-fusion-bytes={fn.bytes}>
              {tx`${bytesText(fn.bytes)} bytes`}
            </span>
          )}
        </>
      )}
      {compiling && (
        <span className={own.compiling} role="status" data-fusion-compiling="">
          <Icon name="work" small />
          {tx("Compiling again")}
        </span>
      )}
      <span className={kit.grow} />
      {showing && (
        <div className={kit.modes} role="tablist" aria-label={tx("Fusion's code")}>
          <button
            type="button"
            role="tab"
            aria-selected={view === "wasm"}
            onClick={() => void executeAction("studio.fusion.wasm")}
          >
            {tx("WebAssembly")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "machine"}
            onClick={() => void executeAction("studio.fusion.machine")}
          >
            {tx("Machine code")}
          </button>
        </div>
      )}
      {code?.engine && (
        <span className={own.engine} title={code.engine} data-fusion-engine={code.engine}>
          {tx`engine ${engineShort(code.engine)}`}
        </span>
      )}
      <button
        type="button"
        className={kit.ib}
        aria-label={tx("Close Fusion's code")}
        title={tx("Close the panel")}
        onClick={() => void executeAction("studio.dock.close")}
      >
        <Icon name="x" small />
      </button>
    </div>
  );

  const shell = (body: ReactNode) => (
    <div className={own.panel} data-testid="studio-fusion-code">
      {head}
      {body}
    </div>
  );

  if (!game?.marked.length)
    return shell(
      <p className={own.none}>
        {tx("No class of this game is marked [FusionCompile]: Fusion compiles nothing of it.")}
      </p>,
    );

  if (refusals.length)
    return shell(
      <div className={own.refused} data-fusion-code-state="refused">
        <p className={own.refusedSays}>
          <Icon name="fail" small className={own.fail} />
          {refusals.length === 1
            ? tx("Fusion refuses a line, so it has no code to show. Change the line, or take the class's mark off.")
            : tx`Fusion refuses ${count} lines, so it has no code to show. Change them, or take the class's mark off.`}
        </p>
        <span className={fus.places} role="list">
          {refusals.map((p, i) => {
            const what = refusalOf(p.message)?.what.replace(/`/g, "") ?? p.message;
            const place = `${name(p.file ?? project ?? "")}:${(p.line ?? 0) + 1}`;
            const capital = what.charAt(0).toUpperCase() + what.slice(1);
            return (
              <button
                key={i}
                type="button"
                role="listitem"
                className={fus.place}
                data-fusion-place={place}
                onClick={() => void executeAction("studio.problems.open", { file: p.file, line: p.line ?? 0 })}
              >
                <span className={fus.placeAt}>{place}</span>
                <span className={fus.placeWhat}>{tx`${capital} is not in Fusion`}</span>
              </button>
            );
          })}
        </span>
      </div>,
    );

  if (!code)
    return shell(
      failed ? (
        <p className={own.none}>{failed}</p>
      ) : (
        <p className={own.none} data-fusion-code-state="compiling">
          {tx("Fusion is compiling the game's C# to say its code. This takes a few seconds.")}
        </p>
      ),
    );

  if (code.kind === "older")
    return shell(
      <p className={own.none} data-fusion-code-state="older">
        {code.engine
          ? tx`This engine (${engineShort(code.engine)}) does not say Fusion's code method by method: its inspector has no --functions. A newer engine does.`
          : tx(
              "This engine does not say Fusion's code method by method: its inspector has no --functions. A newer engine does.",
            )}
      </p>,
    );

  if (code.kind !== "code")
    return shell(
      <p className={own.none} data-fusion-code-state="none">
        {code.why ?? tx("Fusion has no module to say for this game.")}
      </p>,
    );

  const groups = groupsOf(code, game.scripts);
  const size = bytesText(code.moduleBytes);
  const compiler = code.compiler ?? tx("no C compiler");
  const listing = fn ? (view === "wasm" ? fn.wasm : fn.machine) : null;

  return shell(
    <>
      <div className={clsx(own.body, compiling && own.stale)} data-fusion-code-state="code">
        {/* Not a `nav`: the editor's area hides its own (CodeText.css), and the dock is in it. */}
        <div className={own.methods} role="navigation" aria-label={tx("Methods Fusion compiled")}>
          {groups.map((g) => (
            <div key={g.file ?? ""} role="group" aria-label={g.file ? name(g.file) : tx("The engine's library")}>
              <div className={own.group}>{g.file ? name(g.file) : tx("The engine's library")}</div>
              {g.functions.map((f) => (
                <button
                  key={f.function}
                  type="button"
                  className={own.row}
                  aria-current={f === fn || undefined}
                  data-fusion-function={f.function}
                  title={tx`function ${f.function} of the module`}
                  onClick={() => void executeAction("studio.fusion.pick", { file: f.file, method: f.method })}
                >
                  <span className={own.rowName}>{f.method}</span>
                  {f.inlined && <span className={own.rowTag}>{tx("folded")}</span>}
                  <span className={own.rowBytes}>{f.bytes !== null ? bytesText(f.bytes) : ""}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className={own.source}>
          {fn?.file && text !== null && !lines.length && (
            <p className={own.note}>
              {tx("No line of this script is this method's own: the engine wrote it from its library for the script.")}
            </p>
          )}
          {fn?.file && text !== null ? (
            <SourceView file={fn.file} text={text} lines={lines} loops={loops} onLine={pickLine} />
          ) : (
            <p className={own.none}>
              {fn && !fn.file
                ? tx(
                    "A method of the engine's library, which the game's code calls: it has no line of the game's scripts.",
                  )
                : null}
            </p>
          )}
        </div>
        <div className={own.right}>
          {fn && view === "machine" && fn.inlined ? (
            <Folded code={code} fn={fn} />
          ) : listing ? (
            <ListingView
              kind={view}
              text={listing}
              label={view === "wasm" ? tx`The WebAssembly of ${fn!.method}` : tx`The machine code of ${fn!.method}`}
            />
          ) : (
            <p className={own.none}>
              {view === "machine"
                ? (code.machineNone ?? tx("The engine made no machine code of this method here."))
                : tx("The engine said no WebAssembly text of this method.")}
            </p>
          )}
        </div>
      </div>
      <div className={own.foot} data-fusion-foot={view}>
        {view === "wasm"
          ? tx`WebAssembly, as the module has it: what a web page runs. The module is ${size} bytes.`
          : tx`Machine code an export makes on this computer, not what a phone or another computer runs: ${code.arch}, ${compiler}.`}
      </div>
    </>,
  );
}

/** A method the C compiler took into its callers: it says so, and names each, a click away. */
function Folded({ code, fn }: { code: EngineFusionCode; fn: EngineFusionFunction }) {
  const tx = useTx();
  const callers = callersOf(code, fn);
  const [way, setWay] = useState<string | null>(null);
  const found = way ? code.exports.find((e) => e.name === way) : null;
  const shown = found ? { ...found, method: found.name } : null;
  if (shown?.machine)
    return (
      <div className={own.wayIn}>
        <div className={own.wayHead}>
          <button type="button" className={own.back} onClick={() => setWay(null)}>
            {tx`Back to ${fn.method}`}
          </button>
          <span>{tx`The machine code of ${shown.name}, a way into the module`}</span>
        </div>
        <ListingView kind="machine" text={shown.machine} label={tx`The machine code of ${shown.method}`} />
      </div>
    );
  const go = (caller: Caller) => {
    if (caller.kind === "method")
      void executeAction("studio.fusion.pick", { file: caller.fn.file, method: caller.fn.method });
    else if (caller.kind === "export") setWay(caller.name);
  };
  return (
    <div className={own.folded} data-fusion-folded="">
      <p className={own.foldedSays}>
        {tx(
          "The C compiler took this method into the functions that call it: it has no machine code of its own. Its code is in theirs.",
        )}
      </p>
      <span className={fus.places} role="list" aria-label={tx("Its callers")}>
        {callers.length === 0 && <span className={fus.placeWhat}>{tx("Nothing in the module calls it.")}</span>}
        {callers.map((caller) => (
          <button
            key={"fn" in caller ? caller.fn.function : caller.function}
            type="button"
            role="listitem"
            className={fus.place}
            data-fusion-caller={
              caller.kind === "method" ? caller.fn.method : caller.kind === "export" ? caller.name : caller.function
            }
            disabled={caller.kind === "function"}
            onClick={() => go(caller)}
          >
            <span className={fus.placeAt}>
              {caller.kind === "method"
                ? caller.fn.method
                : caller.kind === "export"
                  ? caller.name
                  : tx`function ${caller.function}`}
            </span>
            <span className={fus.placeWhat}>
              {caller.kind === "method"
                ? caller.fn.inlined
                  ? tx("itself folded into its callers")
                  : tx`${bytesText(caller.fn.bytes ?? 0)} bytes`
                : caller.kind === "export"
                  ? tx("a way into the module, which the engine calls")
                  : tx("not said by the engine")}
            </span>
          </button>
        ))}
      </span>
    </div>
  );
}
