/**
 * The actions of the Animation layout: the layout itself, a clip or a picture's clips picked,
 * a value of a clip written into the project file, a section of the clip's inspector opened,
 * and the ways out of it (a clip's line in Code, a thing that plays it).
 */
import { executeAction } from "@/platform/actions";
import type { StudioAction } from "./actions";
import { setArrangement, useArrangement } from "./arrangement";
import { addClip, openClips, pickClip, pickedClip, showClipSection, showSheet, useClips, writeClip } from "./clipStore";
import type { ClipChange } from "./clips";
import { useDock } from "./dock";
import { setStudioLayout, useStudioLayout } from "./layout";
import { PROJECT_CONTEXT } from "./model";
import { useStudio } from "./store";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;
const numbers = (said: unknown): [number, number] | null =>
  Array.isArray(said) && said.length === 2 && said.every((n) => typeof n === "number")
    ? (said as [number, number])
    : null;

/** The change a `studio.clip.set` argument asks for; null when it asks for none this knows. */
export function changeOf(arg: Record<string, unknown>): ClipChange | null {
  const { set, value, frame } = arg;
  if ((set === "frame" || set === "at") && numbers(value)) return { set, value: numbers(value)! };
  if ((set === "count" || set === "fps") && typeof value === "number") return { set, value };
  if (set === "loop" && typeof value === "boolean") return { set, value };
  if (set === "end" && typeof value === "string") return { set, value };
  if (set === "event" && typeof frame === "number" && typeof value === "string") return { set, frame, value };
  return null;
}

export function clipActions(): StudioAction[] {
  return [
    {
      id: "studio.layout.animation",
      title: "Animation layout",
      sentence: "Show an animation's clips on their sheet",
      description:
        "Arranges the game window for an animation's clips: the assets over the clips of a picture, the picture with each clip's frames outlined where the game was, the picked clip in the Inspector, and which clip a thing plays on the timeline. Pressed again, the window as at rest. Argument: { clip }, optional, a clip of the project file's [clips] to pick.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["clips", "animation", "sheet", "frames"],
      run: async ({ arg }) => {
        const clip = record(arg)?.clip;
        if (useStudioLayout.getState().layout !== "studio") setStudioLayout("studio");
        if (useArrangement.getState().arrangement === "animation" && typeof clip !== "string") {
          setArrangement("game");
          return;
        }
        await openClips(typeof clip === "string" ? clip : undefined);
      },
    },
    {
      id: "studio.clip.pick",
      title: "Pick a clip",
      description:
        "Picks a clip of the project file's [clips] in the Animation layout: its frames are outlined on its picture, and the Inspector shows it. Argument: the clip's name, or { name }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const name = typeof arg === "string" ? arg : record(arg)?.name;
        if (typeof name === "string") pickClip(name);
      },
    },
    {
      id: "studio.clip.sheet",
      title: "Show a picture's clips",
      description:
        "Shows, in the Animation layout, the clips on one picture and picks the first of them. Argument: { image }, the picture's path as the clips name it; null for the clips that name none.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const image = record(arg)?.image;
        if (typeof image === "string" || image === null) showSheet(image);
      },
    },
    {
      id: "studio.clip.set",
      title: "Set a value of a clip",
      description:
        'Writes one value of a clip into its line of the project file\'s [clips], as one step that Undo takes back; the game then loads its files again. What the engine refuses is said in its words, with nothing written. Argument: { clip?, set, value }, set being frame or at (value [a, b]), count or fps (a number), loop (true or false), end (an event\'s name, "" for none) or event (with frame, from 0; value the event\'s name, "" to take it away). Without clip, the picked clip.',
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const asked = record(arg);
        const change = asked && changeOf(asked);
        const name = typeof asked?.clip === "string" ? asked.clip : useClips.getState().picked;
        if (change && name) await writeClip(name, change);
      },
    },
    {
      id: "studio.clip.section",
      title: "Open or fold a section of the clip",
      description:
        "Opens a section of the clip's inspector, or folds it: clip, events or plays. Argument: { name, open }; without open, the other of what it is.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const got = record(arg);
        const name = typeof arg === "string" ? arg : got?.name;
        if (typeof name !== "string") return;
        showClipSection(name, typeof got?.open === "boolean" ? got.open : !(useClips.getState().open[name] ?? false));
      },
    },
    {
      id: "studio.clip.add",
      title: "Add a clip on this sheet",
      sentence: "Add a clip on the picture shown",
      description:
        "Adds a clip to the project file's [clips], on the picture the Animation layout shows: one frame of the picked clip's size at the picture's corner, named clip, clip_2… as the file has none of that name. One step that Undo takes back.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        if (useArrangement.getState().arrangement !== "animation") await openClips();
        await addClip();
      },
    },
    {
      id: "studio.clip.image",
      title: "Show the clip's picture in the assets",
      description: "Opens the game's files in the dock on the picture the picked clip is on.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async () => {
        const image = pickedClip(useClips.getState())?.image;
        if (!image) return;
        if (useDock.getState().panel !== "assets") await executeAction("studio.assets.show");
        await executeAction("studio.assets.pick", { path: image });
      },
    },
    {
      id: "studio.clip.openSource",
      title: "Show the clip in Code",
      sentence: "Show the picked clip in Code",
      description: "Opens the line of the project file that writes the picked clip.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const s = useClips.getState();
        const clip = pickedClip(s);
        if (clip) await executeAction("studio.why.open", { file: s.file, line: clip.line });
      },
    },
    {
      id: "studio.clip.player",
      title: "Go to a thing that plays the clip",
      description:
        "Leaves the Animation layout for the window at rest with a thing picked: one that plays the clip. Argument: { name }, the thing's name as the game lists it.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const name = record(arg)?.name;
        const thing = useStudio.getState().entities.find((e) => e.name === name || e.id === name);
        if (!thing) return;
        setArrangement("game");
        await executeAction("studio.selectEntity", thing.id);
      },
    },
  ];
}
