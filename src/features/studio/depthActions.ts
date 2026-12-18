/**
 * What a 3D game's picture has besides the handles: whose axes the handles run along, and the
 * eye it is drawn from: the editor's with perspective, flat from above, the front or the side
 * (r191 on), or the game's camera again.
 */
import type { StudioAction } from "./actions";
import { useAxes } from "./move3d";
import { lookDeep, lookFlat, lookFrom, type Flat } from "./ownEye";
import { is3D } from "./space";
import { useStudio } from "./store";
import { keepHour, previewHour, putBackHour } from "./sunPreview";
import { useTrial } from "./trial";

/** While a change is compared both sides are the game camera's: the kept game draws from no other eye. */
const comparing = () => useTrial.getState().comparing;

/** The same context `actions.ts` names RUNNING_CONTEXT: a game stands ready. */
const RUNNING = "studio.running";

export function depthActions(): StudioAction[] {
  return [
    {
      id: "studio.axes.own",
      title: "Handles along the world's axes, or the thing's own",
      sentence: "Handles along the thing's own axes",
      description:
        "In a 3D game: the arrows a thing is moved by and the rings it is turned by run along the world's axes; pressed, along the picked thing's own, as it is turned. Pressed again, the world's. L over the paused game.",
      category: "Game",
      when: RUNNING,
      toggled: () => useAxes.getState().own,
      run: () => {
        if (is3D(useStudio.getState().components) && !useAxes.getState().pulling)
          useAxes.setState((s) => ({ own: !s.own }));
      },
    },
    {
      id: "studio.eye.game",
      title: "Look through the game's camera",
      sentence: "Look through the game's camera",
      description: "In a 3D game looked at from the editor's own eye (Orbit): the picture is the game camera's again.",
      category: "Game",
      when: RUNNING,
      run: () => lookFrom(null),
    },
    {
      id: "studio.eye.perspective",
      title: "Perspective",
      sentence: "Look with perspective",
      description:
        "In a 3D game whose engine draws from an eye of the editor's: the picture with perspective, from the game camera's place, or from where the flat view showed as much. Orbit, Pan and the wheel move it. 5 over the paused game.",
      category: "Game",
      when: RUNNING,
      run: () => (comparing() ? undefined : lookDeep()),
    },
    ...FLATS.map(([flat, title, description]): StudioAction => ({
      id: `studio.eye.${flat}`,
      title,
      sentence: title,
      description,
      category: "Game",
      when: RUNNING,
      run: () => (comparing() ? undefined : lookFlat(flat)),
    })),
    {
      id: "studio.sun.hour",
      title: "Show the sun at an hour",
      sentence: false,
      description:
        "In a 3D game with a sun picked: its turn, colour and strength as at that time of day, in the running game only; nothing is written until Keep. Argument: the hour, 0 to 24 (17.85 is 17:51).",
      category: "Game",
      when: RUNNING,
      hidden: true,
      run: ({ arg }) => {
        if (typeof arg === "number" && arg >= 0 && arg < 24) void previewHour(arg);
      },
    },
    {
      id: "studio.sun.keep",
      title: "Keep the time of day",
      sentence: "Keep the sun's time of day",
      description:
        "Writes the sun's turn, colour and strength shown for the time of day where the sun is written: its Transform's and its Light's lines, one change that one Undo takes back.",
      category: "Game",
      when: RUNNING,
      run: () => keepHour(),
    },
    {
      id: "studio.sun.putBack",
      title: "Put the sun back",
      sentence: "Put the sun back as it was",
      description: "The sun shown for a time of day goes back to what the game had before; nothing was written.",
      category: "Game",
      when: RUNNING,
      run: () => putBackHour(),
    },
  ];
}

/** The flat views, each with its name and what it is: the keys are the frame's. */
const FLATS: [Flat, string, string][] = [
  [
    "top",
    "Top view",
    "In a 3D game whose engine draws flat views (r191 on): the picture with no perspective, from above, at the picked thing or the point the picture looks at. 7 over the paused game.",
  ],
  [
    "front",
    "Front view",
    "In a 3D game whose engine draws flat views (r191 on): the picture with no perspective, from the front, looking down the world's -z. 1 over the paused game.",
  ],
  [
    "side",
    "Side view",
    "In a 3D game whose engine draws flat views (r191 on): the picture with no perspective, from the right side, looking down the world's -x. 3 over the paused game.",
  ],
];
