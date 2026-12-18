/**
 * In Code, under the game's rail: what the script in front holds, as code frame 1 draws it.
 * "Script" names the file, with the tuning numbers it reads as the engine has them now (a row
 * opens the project file where the number is written); "state" says what the script keeps
 * between steps, the engine's `script.state`, in a line while folded and a row a key when
 * open, read again as the game steps. Nothing is shown for a file that is not one of the
 * game's scripts. The numbers are not set here: the door has no way to set one yet.
 */
import { create } from "zustand";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { editorService } from "@/workbench/contributions";
import { useFrontFile } from "./frontFile";
import { Chevron } from "./KindTree";
import { projectFolder, relativeTo } from "./model";
import { usePause } from "./pause";
import own from "./ScriptHolds.module.css";
import { useStudio } from "./store";
import { scriptTouches, stateLine, stateValue } from "./touches";
import { useTuning } from "./tuning";

/** While the game plays its state is read at most this often. */
const READ_EVERY_MS = 250;

const useFolds = create<{ script: boolean; state: boolean }>(() => ({ script: true, state: false }));

/** What `script` keeps now, as the engine says; null while not read, or for a file the game does not run. */
function useKept(script: string | null): Record<string, unknown> | null {
  const step = useStudio((s) => s.step);
  const phase = useStudio((s) => s.phase);
  const reloads = useStudio((s) => s.reloads);
  const [kept, setKept] = useState<{ of: string; state: Record<string, unknown> } | null>(null);
  const last = useRef(0);
  useEffect(() => {
    if (!script || phase !== "ready") return;
    let gone = false;
    const read = async () => {
      last.current = Date.now();
      try {
        const said = JSON.parse(await call(commands.engineRead("script.state", JSON.stringify({ name: script })))) as {
          states?: Record<string, Record<string, unknown>>;
        };
        const state = said.states?.[script];
        if (!gone) setKept(state && typeof state === "object" ? { of: script, state } : null);
      } catch {
        // Not a script the game runs (a library), or an engine that does not say.
        if (!gone) setKept(null);
      }
    };
    const wait = Math.max(0, READ_EVERY_MS - (Date.now() - last.current));
    const timer = setTimeout(() => void read(), wait);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [script, phase, step, reloads]);
  return script && phase === "ready" && kept?.of === script ? kept.state : null;
}

/** "slime_speed" as a person reads a setting: "Slime speed". */
const asLabel = (name: string) => name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const numberText = (value: number) => String(Number(value.toFixed(4)));

export function ScriptHolds() {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const scripts = useStudio((s) => s.info?.scripts);
  const tuned = useTuning((s) => s.values);
  const folds = useFolds();
  const front = useFrontFile();
  const root = project ? projectFolder(project) : null;
  const path = front && root ? relativeTo(root, front.path) : null;
  const script = path && scripts?.includes(path) ? path : null;
  const reads = useMemo(() => (script && front ? scriptTouches(front.text).tuning : []), [script, front]);
  const kept = useKept(script);
  // Held at a line of this script: the thing it was running for, as the engine names it.
  const heldFor = usePause((s) => (s.pause?.frames[0]?.script === script ? s.pause.entity : null));
  // The engine says which thing by its id (e26.0): here it is said by its name, as everywhere,
  // and a thing with no name is not said by a number.
  const things = useStudio((s) => s.entities);
  const forThing = heldFor ? (things.find((e) => e.id === heldFor || e.name === heldFor)?.name ?? null) : null;
  if (!script || !project) return null;
  const numbers = reads.flatMap((read) => {
    const now = tuned?.find((t) => t.name === read.name);
    return now ? [now] : [];
  });
  // Where the project file writes a tuning number: the line of its name under [tuning].
  const openNumber = async (name: string) => {
    const text = await call(commands.fsReadText(project)).catch(() => "");
    const lines = text.split("\n");
    const table = lines.findIndex((l) => /^\s*\[tuning\]/.test(l));
    const at = lines.findIndex((l, i) => i > table && new RegExp(`^\\s*${name}\\s*=`).test(l));
    void editorService().openFile(project, {
      focus: true,
      selection: { line: Math.max(0, table >= 0 && at >= 0 ? at : table), col: 0 },
    });
  };
  const file = script.replace(/^.*\//, "");
  const keys = kept ? Object.keys(kept) : [];
  return (
    <div className={own.holds} data-testid="studio-script-holds">
      <button
        type="button"
        className={own.head}
        data-sec="script"
        aria-expanded={numbers.length ? folds.script : undefined}
        onClick={() => useFolds.setState({ script: !folds.script })}
      >
        {/* The frame's head opens downward; with no numbers to show it stands open over nothing. */}
        <Chevron open={numbers.length ? folds.script : true} />
        {tx("Script")}
        <span className={own.sum}>{forThing ? `${file} · ${tx`running for ${forThing}`}` : file}</span>
      </button>
      {folds.script && numbers.length > 0 && (
        <div className={own.rows}>
          {numbers.map((number) => (
            <button
              key={number.name}
              type="button"
              className={own.kv}
              data-tuning={number.name}
              title={tx`tuning.${number.name}: opens where the project file writes it`}
              onClick={() => void openNumber(number.name)}
            >
              <span className={own.label}>{asLabel(number.name)}</span>
              <span className={clsx(own.box, number.file !== null && number.value !== number.file && own.set)}>
                {numberText(number.value)}
              </span>
            </button>
          ))}
        </div>
      )}
      {kept && (
        <>
          <button
            type="button"
            className={own.head}
            data-sec="state"
            aria-expanded={keys.length ? folds.state : undefined}
            onClick={() => useFolds.setState({ state: !folds.state })}
          >
            {keys.length ? <Chevron open={folds.state} /> : <span className={own.noChevron} />}
            <span className={own.code}>state</span>
            <span className={own.sum} data-testid="studio-script-state">
              {keys.length ? stateLine(kept) : tx("keeps nothing yet")}
            </span>
          </button>
          {folds.state && keys.length > 0 && (
            <div className={clsx(own.rows, own.kept)} role="list" aria-label={tx`What ${file} keeps`}>
              {keys.map((key) => (
                <div key={key} role="listitem" className={own.keptRow}>
                  <span className={own.label}>{key}</span>
                  <span className={own.keptValue}>{stateValue(kept[key])}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
