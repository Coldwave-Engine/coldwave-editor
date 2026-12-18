/** The engine's measurements at the foot of the window. */
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import entry from "./ProfilerEntry.module.css";
import { useStudio } from "./store";
import { useStepCost } from "./stepCost";
import { usePasses } from "./passes";
import { is3D } from "./space";
import styles from "./Surface.module.css";
import { placed } from "./placeNames";

/** What the last step took the engine, how many draws its picture took, and how many things there are. */
export function Stats() {
  const tx = useTx();
  // What the step on screen took, as the engine measured it (profile.steps, the Step cost
  // lane's own number); nothing from an engine that cannot say. The profile's own total is
  // the last request's, not a step's.
  const step = useStudio((s) => s.step);
  const ms = useStepCost((s) => (s.engine === "answers" && s.here?.step === step ? s.here.ms : null));
  // How many draws the last frame took (the catalog says it as "{value} draws").
  const value = useStudio((s) => s.profile?.draws ?? null);
  const things = useStudio((s) => s.entities.length);
  // A 3D game's frame is drawn in passes: how many the engine compiled, when it says (the depth frame's).
  const passes = usePasses((s) => s.count);
  const solid = useStudio((s) => is3D(s.components));
  const parts = [
    ms !== null ? `${ms.toFixed(ms >= 10 ? 1 : 2)} ms` : null, // the frames' "0.35 ms" (F), "23.9 ms" (rest frame 10)
    value !== null ? (value === 1 ? tx("1 draw") : tx`${value} draws`) : null,
    solid && passes !== null ? (passes === 1 ? tx("1 pass") : tx`${passes} passes`) : null,
  ].filter(Boolean);
  // Beside the pace's line the frame keeps the step's time and its draws: the things give way.
  // One press on them opens the Profiler on the frames, where these numbers come from.
  return (
    <button
      type="button"
      className={clsx(styles.dockStats, entry.stats)}
      data-testid="studio-stats"
      title={tx("What the last step took the engine")}
      onClick={() => void executeAction("studio.profiler.frames")}
    >
      {parts.join(" · ")}
      <span data-stat="things">
        {parts.length ? " · " : ""}
        {things === 1 ? tx("1 thing") : tx`${things} things`}
      </span>
    </button>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ Stats });
