/** A recording's facts and actions, using the viewer's spacing and the kit's buttons. */
import { useEffect, type ReactNode } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import type { Shown } from "./AssetViewer";
import { useGameTest } from "./gameTest";
import { useRecord } from "./record";
import { inputSummary, useRunFile, useRunPlayback } from "./runFile";
import { useStudio } from "./store";
import { clock, grouped } from "./time";
import look from "./ViewerRun.module.css";

/** What the run is doing now, or why it cannot play: said in the viewer and in the Inspector. */
function RunState({ path }: { path: string }) {
  const tx = useTx();
  const phase = useRecord((s) => s.phase);
  const playback = useRunPlayback();
  const project = useStudio((s) => s.project);
  const playing = useStudio((s) => s.playing);
  const step = useStudio((s) => s.step);
  const error = useStudio((s) => s.problem);
  if (phase !== "idle")
    return (
      <p role="status">
        {phase === "recording"
          ? tx("A run is being recorded. Stop recording before playing a saved run.")
          : tx("A recorded run is being named. Save it or throw it away before playing another.")}
      </p>
    );
  if (playback.path !== path || playback.project !== project) return null;
  if (playback.failure || error) return <p role="alert">{tx(playback.failure || error || "")}</p>;
  if (playing) return <p role="status">{tx("Playing this run")}</p>;
  if (playback.steps > 0 && step === playback.steps) return <p role="status">{tx`Finished at step ${step}`}</p>;
  return null;
}

function RunUses({ path }: { path: string }) {
  const tx = useTx();
  const read = useRunFile(path);
  const phase = useRecord((s) => s.phase);
  return (
    <div className={look.uses}>
      {read?.failure && <p role="alert">{tx(read.failure)}</p>}
      {read?.data?.projects.map((file) => (
        <button
          key={file}
          type="button"
          className={clsx(kit.btn, kit.quiet)}
          onClick={() => void executeAction("studio.why.open", { file, line: 1 })}
        >
          {file}
        </button>
      ))}
      {read?.data?.projects.length === 0 && (
        <>
          <p>{tx("Recorded, but not kept as a test.")}</p>
          <button
            type="button"
            className={kit.btn}
            disabled={phase !== "idle"}
            onClick={() => void executeAction("studio.run.keepFile", { path })}
          >
            {tx("Save the recorded run as a test")}
          </button>
        </>
      )}
    </div>
  );
}

/** The Inspector's Used by for a run: the test that plays it and what the run is doing, at the part's own inset. */
export function RunPart({ path }: { path: string }) {
  return (
    <div className={look.part}>
      <RunUses path={path} />
      <RunState path={path} />
    </div>
  );
}

/** A saved run playing on the stage, or played to its end, for a moment in the dock line: the file is no longer on screen. */
export function useRunPlayed(): { what: ReactNode; kind: string } | null {
  const tx = useTx();
  const path = useRunPlayback((s) => (s.steps > 0 && !s.failure ? s.path : null));
  const steps = useRunPlayback((s) => s.steps);
  const playing = useStudio((s) => s.playing);
  const step = useStudio((s) => s.step);
  const done = !playing && step === steps;
  if (!path || (!playing && !done)) return null;
  return {
    what: (
      <span>
        <b>{path}</b> · {done ? tx`Finished at step ${step}` : tx("Playing this run")}
      </span>
    ),
    kind: `run:${path}:${done}`,
  };
}

export function ViewerRun({ path, shown }: { path: string; shown: Shown }) {
  const tx = useTx();
  const read = useRunFile(path);
  const phase = useRecord((s) => s.phase);
  const seeking = useStudio((s) => s.seeking);
  const ready = useStudio((s) => s.phase === "ready");
  const result = useGameTest((s) => s.result);
  const testing = useGameTest((s) => s.running);
  const run = read?.data;
  const summary = run ? inputSummary(run.inputs, run.steps) : [];
  const [count, time] = run ? [grouped(run.steps), clock(run.steps)] : ["", ""];
  const duration = run ? tx`${count} steps · ${time}` : null;
  const players = new Set(summary.map((input) => input.player)).size > 1;
  useEffect(() => {
    shown.play(null);
    shown.say(duration);
  });
  const test = result?.each?.find((test) => run?.projects.includes(test.run));
  return (
    <div className={look.room} data-room="run">
      <article className={look.run}>
        <h2>
          <Icon name="play" />
          {path.replace(/^tests\/|\.run$/g, "")}
        </h2>
        {read?.failure && <p role="alert">{tx(read.failure)}</p>}
        {run && (
          <>
            <dl>
              <div>
                <dt>{tx("Length")}</dt>
                <dd>{duration}</dd>
              </div>
              <div>
                <dt>{tx("Input")}</dt>
                <dd>
                  {summary.length
                    ? summary.map((input) => {
                        const [times, count] = [grouped(input.holds), grouped(input.steps)];
                        const held = input.holds === 1 ? tx("held once") : tx`held ${times} times`;
                        const steps = input.steps === 1 ? tx("1 step") : tx`${count} steps`;
                        const player = input.player + 1;
                        return (
                          <p key={`${input.player}:${input.action}`}>
                            <b>{input.action}</b>
                            {players && <> · {tx`player ${player}`}</>} · {held} · {steps}
                          </p>
                        );
                      })
                    : tx("Nothing is held in this run.")}
                </dd>
              </div>
              <div>
                <dt>{tx("Used by")}</dt>
                <dd>
                  <RunUses path={path} />
                </dd>
              </div>
              <div>
                <dt>{tx("Test")}</dt>
                <dd>
                  {testing
                    ? tx("Testing the run")
                    : !test || test.noReplay
                      ? tx("Not run yet")
                      : test.passed
                        ? tx("The test passes")
                        : tx(test.line)}
                </dd>
              </div>
            </dl>
            <RunState path={path} />
            <div className={look.buttons}>
              {phase === "idle" && (
                <button
                  type="button"
                  className={clsx(kit.btn, kit.forward)}
                  disabled={seeking || !ready || run.steps === 0}
                  onClick={() => void executeAction("studio.run.playFile", { path })}
                >
                  {tx("Play this run")}
                </button>
              )}
              {run.projects.length > 0 && (
                <button
                  type="button"
                  className={clsx(kit.btn, kit.quiet)}
                  onClick={() => void executeAction("studio.run.showTests", { path })}
                >
                  {tx("Show in Tests")}
                </button>
              )}
            </div>
          </>
        )}
        {!run && <RunState path={path} />}
      </article>
    </div>
  );
}
