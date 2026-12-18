/**
 * The dock's open panel, wherever the layout keeps its dock: over the game's lanes (Game), or
 * under the editor's line (Code, CodeDock.tsx). One panel at a time, each a region by its name.
 */
import { useTx } from "@/platform/i18n";
import clsx from "clsx";
import { AssetsDock } from "./AssetsDock";
import { TestsPanel } from "./DockPanels";
import type { DockPanel } from "./dock";
import { LandingPanel } from "./LandingPanel";
import landing from "./LandingPanel.module.css";
import { PacePanel } from "./Pace";
import { usePause } from "./pause";
import { PauseWatches } from "./PauseWatches";
import { ProblemsPanel } from "./ProblemsPanel";
import { StepProfiler } from "./StepProfiler";
import { StepsBehind } from "./StepsBehind";
import { SavesPanel } from "./SavesPanel";
import { SelfPanel } from "./SelfPanel";
import { StatePanel } from "./StatePanel";
import { StopPanel } from "./StopPanel";
import { FusionCode } from "./FusionCode";

export function OpenPanel({
  panel,
  className,
  assetsOwn = false,
}: {
  panel: DockPanel | null;
  className: string | undefined;
  /** Over the lanes the assets draw their own region; elsewhere they fill the panel's. */
  assetsOwn?: boolean;
}) {
  const tx = useTx();
  const pause = usePause((s) => s.pause);
  if (panel === "landing")
    return (
      <div className={clsx(className, landing.whole)} role="region" aria-label={tx("Landing")}>
        <LandingPanel />
      </div>
    );
  if (panel === "tests")
    return (
      <div className={className} role="region" aria-label={tx("Tests")}>
        <TestsPanel />
      </div>
    );
  if (panel === "problems")
    return (
      <div className={className} role="region" aria-label={tx("Problems")}>
        <ProblemsPanel />
      </div>
    );
  if (panel === "pace")
    return (
      <div className={className} role="region" aria-label={tx("Where a picture's time goes")}>
        <PacePanel />
      </div>
    );
  if (panel === "self")
    return (
      <div className={className} role="region" aria-label={tx("The editor's own speed")}>
        <SelfPanel />
      </div>
    );
  if (panel === "behind")
    return (
      <div className={className} role="region" aria-label={tx("Why the game is behind")}>
        <StepsBehind />
      </div>
    );
  if (panel === "stopped" && pause)
    return (
      <div className={className}>
        <StopPanel pause={pause} watches={<PauseWatches />} />
      </div>
    );
  if (panel === "assets")
    return assetsOwn ? (
      <AssetsDock />
    ) : (
      <div className={className}>
        <AssetsDock />
      </div>
    );
  if (panel === "saves")
    return (
      <div className={className} role="region" aria-label={tx("Saves")}>
        {/* Its head has the close button, as the Profiler's has. */}
        <SavesPanel />
      </div>
    );
  if (panel === "state")
    return (
      <div className={className} role="region" aria-label={tx("State")}>
        {/* Its head has the close button, as the saves' has. */}
        <StatePanel />
      </div>
    );
  if (panel === "fusion")
    return (
      <div className={className} role="region" aria-label={tx("Fusion's code")}>
        <FusionCode />
      </div>
    );
  if (panel === "profiler")
    return (
      <div className={className} role="region" aria-label={tx("Profiler")}>
        {/* Its head has the close button, as the frame draws it. */}
        <StepProfiler />
      </div>
    );
  return null;
}
