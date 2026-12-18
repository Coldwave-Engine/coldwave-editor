/** What the game asks of the display (`[window] fps` and `vsync`, `[render] scale`), set through the engine door. */
import { tx } from "@/platform/i18n";
import { call, commands, type EngineDisplayField } from "@/platform/ipc";
import { notifications } from "@/workbench/contributions";
import { errorText } from "./model";
import { useStudio } from "./store";
import { refreshSteps } from "./trial";
import { writingScene } from "./tweaks";

/** Sets one display key in the project file, or takes it out (null: the engine's own). */
export async function setDisplay(field: EngineDisplayField, value: string | null): Promise<void> {
  const project = useStudio.getState().project;
  if (!project) return;
  try {
    const step = await writingScene(project.replace(/\\/g, "/"), () => call(commands.engineSetDisplay(field, value)));
    if (step > 0) void refreshSteps();
  } catch (e) {
    notifications().notify({
      level: "error",
      title: tx("The display was not set"),
      body: errorText(e),
      key: "studio.display",
    });
  }
}
