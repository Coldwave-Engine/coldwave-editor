/** The game's frame size, `[window] size` in its project file, set through the engine door. */
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { notifications } from "@/workbench/contributions";
import { errorText } from "./model";
import { useStudio } from "./store";
import { refreshSteps } from "./trial";
import { writingScene } from "./tweaks";

/** Sets the frame's size in the project file, or takes it out (null: the engine's own). */
export async function setWindowSize(size: [number, number] | null): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return;
  try {
    const step = await writingScene(project.replace(/\\/g, "/"), () =>
      call(commands.engineSetWindowSize(size?.[0] ?? null, size?.[1] ?? null)),
    );
    if (step > 0) void refreshSteps();
  } catch (e) {
    notifications().notify({
      level: "error",
      title: tx("The window was not set"),
      body: errorText(e),
      key: "studio.window",
    });
  }
}
