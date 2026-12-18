/**
 * The Profiler's passes (the depth frame's sixth): the frame graph as the engine compiled it
 * (`render.passes`), each pass in the order it runs with the draws it made in the last picture
 * (`draw_calls`, r191 on), and the head's count of passes, of those it dropped and of the
 * picture's draws. Read again whenever the step on the rail moves. A pass's time on the
 * graphics card in the last picture is the engine's `gpu_ms`, from an engine that times the
 * card; from one that does not, its column says so, and no number is drawn.
 */
import { useEffect, useState } from "react";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";
import own from "./PassTable.module.css";

/** One pass as the table shows it; `draws` and `gpuMs` null when the engine does not say. */
export interface PassRow {
  name: string;
  draws: number | null;
  gpuMs: number | null;
}

export interface PassesSaid {
  passes: PassRow[];
  culled: number;
}

/** What `render.passes` answered, as the table reads it; null for an answer that is not one. */
export function passesOf(text: string): PassesSaid | null {
  let said: { passes?: unknown; culled?: unknown };
  try {
    said = JSON.parse(text) as typeof said;
  } catch {
    return null;
  }
  if (!Array.isArray(said.passes)) return null;
  const passes = (said.passes as { name?: unknown; draw_calls?: unknown; gpu_ms?: unknown }[])
    .filter((p) => typeof p.name === "string")
    .map((p) => ({
      name: p.name as string,
      draws: typeof p.draw_calls === "number" ? p.draw_calls : null,
      gpuMs: typeof p.gpu_ms === "number" ? p.gpu_ms : null,
    }));
  return { passes, culled: Array.isArray(said.culled) ? said.culled.length : 0 };
}

/** The passes as the engine says them now, read again at each step the rail shows. */
export function usePasses(): PassesSaid | null {
  const step = useStudio((s) => s.step);
  const project = useStudio((s) => s.project);
  const [said, setSaid] = useState<PassesSaid | null>(null);
  useEffect(() => {
    let gone = false;
    void call(commands.engineRead("render.passes", "{}"))
      .then((text) => passesOf(text))
      .catch(() => null)
      .then((read) => {
        if (!gone) setSaid(read);
      });
    return () => {
      gone = true;
    };
  }, [step, project]);
  return said;
}

/** The head's words: "2 passes, 0 culled". */
export function usePassesHead(said: PassesSaid | null): string | null {
  const tx = useTx();
  if (!said) return null;
  const count = said.passes.length;
  const culled = said.culled;
  return count === 1 ? tx`1 pass, ${culled} culled` : tx`${count} passes, ${culled} culled`;
}

export function PassTable({ said }: { said: PassesSaid }) {
  const tx = useTx();
  const untimed = tx("This engine does not time a pass on the graphics card");
  const timed = tx("On the graphics card, in the last picture");
  return (
    <>
      <div className={own.title}>{tx("The passes, as compiled")}</div>
      <div className={own.table} role="table" aria-label={tx("The passes, as compiled")}>
        <div className={own.head} role="row">
          <span role="columnheader">{tx("pass")}</span>
          <span role="columnheader">{tx("draws")}</span>
          <span role="columnheader" title={said.passes.some((p) => p.gpuMs !== null) ? timed : untimed}>
            {tx("ms")}
          </span>
        </div>
        {said.passes.map((pass) => (
          <div key={pass.name} className={own.row} role="row">
            <span role="cell">{pass.name}</span>
            <span role="cell">{pass.draws ?? "—"}</span>
            {pass.gpuMs === null ? (
              <span role="cell" title={untimed}>
                —
              </span>
            ) : (
              <span role="cell">{pass.gpuMs.toFixed(2)}</span>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
