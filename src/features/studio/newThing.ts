/**
 * A new thing, made by hand: empty (a place), a sprite of one of the game's pictures, or a
 * copy of the picked thing. It is a table at the end of the scene file under a free name, the
 * running game has it at once, it is picked, and it is one step on the stack Cmd/Ctrl+Z walks.
 */
import { executeAction } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { showContextMenu, type MenuItem } from "@/ui";
import { listAssets } from "./Assets";
import { measured, useLens } from "./lens";
import { errorText, projectFolder, projectPath, viewCentre } from "./model";
import { refreshGame, useStudio } from "./store";
import { kitIcon } from "./kitIcons";
import { pickWhenListed } from "./things";
import { writingScene } from "./tweaks";
import { noteThingStep, ownEdit, refreshSteps, useTrial } from "./trial";

/** What a new thing is called before it is made free in its scene: its picture's name, or "thing". */
export function thingStem(image: string | null): string {
  if (!image) return "thing";
  const file = image.split(/[\\/]/).pop() ?? "";
  return file.replace(/\.[^.]*$/, "") || "thing";
}

/** The world point at the middle of the game's view as it is looked at now; null while nothing is drawn. */
function centreNow(): { x: number; y: number } | null {
  const m = measured();
  const canvas = document.querySelector<HTMLCanvasElement>("[data-stage] canvas[role='img']");
  if (!m || !canvas?.width || !canvas.height) return null;
  const frame = { width: canvas.width, height: canvas.height };
  return viewCentre(useLens.getState(), m.fitted, frame, useStudio.getState().view);
}

/**
 * Makes a new thing in the scene, at `at` in the world, or else where the middle of the
 * view is: an empty one (a place), or with `image` a sprite of that picture. It is written
 * at the scene's end under a free name, the running game has it at once, it is picked, and
 * it is one step: Cmd/Ctrl+Z takes it out.
 */
export async function addThing(
  image: string | null,
  at?: { x: number; y: number },
  stem: string = thingStem(image),
): Promise<void> {
  const { scene, project, phase } = useStudio.getState();
  const file = project && scene ? projectPath(project, scene) : null;
  if (phase !== "ready" || !scene || !file) return;
  const where = at ?? centreNow() ?? { x: 0, y: 0 };
  const point: [number, number] = [Math.round(where.x), Math.round(where.y)];
  let problem: string | null = null;
  try {
    const done = await writingScene(
      file,
      () => call(commands.engineAddThing(scene, stem, image, point)),
      (done) => done.live,
    );
    if (done.step === 0) problem = tx`${scene} could not be read: nothing was made`;
    else {
      noteThingStep("added", done.name, scene, done.step);
      pickWhenListed([done.name]);
      if (done.live) await refreshGame();
      await ownEdit(scene);
    }
  } catch (e) {
    problem = errorText(e);
  }
  useTrial.setState({ problem });
  await refreshSteps();
}

/**
 * What a new thing can be, at `point` on the screen: an empty thing, a copy of the picked
 * one, or a sprite of one of the game's pictures. Each row runs the action an agent or a
 * shortcut would.
 */
export async function chooseThing(point: { x: number; y: number }): Promise<void> {
  showContextMenu(point, await thingItems());
}

/** The choices of a new thing, as menu items: for the chooser, and the Things pane's + that also offers a scene and a script. */
export async function thingItems(): Promise<MenuItem[]> {
  const { project, selection, entities } = useStudio.getState();
  // The copy names what is picked, as the frame does; with nothing picked it is off.
  const picked = selection ? (entities.find((e) => e.id === selection)?.name ?? null) : null;
  const pictures = project
    ? (await listAssets(projectFolder(project), (path) => call(commands.fsReadDir(path)))).filter(
        (a) => a.kind === "picture",
      )
    : [];
  const items: MenuItem[] = [
    { kind: "action", action: "studio.thing.addEmpty", label: tx("An empty thing"), icon: kitIcon("thing") },
    {
      kind: "action",
      action: "studio.thing.duplicate",
      label: picked ? tx`A copy of ${picked}` : tx("A copy of the picked thing"),
      icon: kitIcon("kept"),
      disabled: selection === null,
    },
  ];
  if (pictures.length) {
    items.push({
      label: tx("A sprite of a picture"),
      icon: kitIcon("image"),
      submenu: pictures.map((a) => ({
        label: a.path,
        verbatim: true,
        run: () => void executeAction("studio.thing.add", { image: a.path }),
      })),
    });
  }
  return items;
}
