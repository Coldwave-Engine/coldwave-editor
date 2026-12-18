/**
 * Make's steps as actions, so a person's keys, Find anything and the editor's agent take the
 * same path the Make view does: open Make for a kind, ask (the words, like which picture, how
 * many tries), pick a try, keep it (on trial, with its note: one step Undo takes away), let the
 * tries go, and show the credits. The agent's tools of the same steps are the host's
 * (`make_tries`, `make_keep`, `make_credits`).
 */
import type { StudioAction } from "../actions";
import { showAssets, showCredits } from "../assetsMode";
import { useDock } from "../dock";
import { fileKindOf, type MakeKind } from "./makeKinds";
import { pickFile } from "../library";
import { PROJECT_CONTEXT } from "../model";
import { useStudio } from "../store";
import { chooseFile, dropHand, startDrawing, startRecording, stopRecording, useHand } from "./handStore";
import { MAKE_KINDS, askTries, dropTries, keepTry, pickTry, readConnections, startReplay, useMake } from "./makeStore";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** The kind an argument names: a file kind (`sheet`) or the word a connection makes it by (`sheets`). */
function kindOf(said: unknown): MakeKind | null {
  return MAKE_KINDS.find(([kind, , makes]) => said === kind || said === makes)?.[0] ?? null;
}

function openMake(kind: MakeKind | null) {
  useDock.setState({ panel: "assets" });
  showAssets("make");
  const state = useMake.getState();
  // Opening the same kind resumes its undecided tries, including their picked preview.
  const resuming = kind === state.kind && state.made && !state.kept;
  if (kind && !resuming && !state.replay && !state.keeping && !state.asking) {
    dropTries();
    pickFile(null);
    useMake.setState({ kind });
  }
}

/** The name of the thing picked in the game, which a kept try is for. */
const pickedName = () => {
  const { entities, selection } = useStudio.getState();
  return entities.find((e) => e.id === selection)?.name ?? null;
};

export function makeActions(): StudioAction[] {
  return [
    ...(["this", "from", "all"] as const).map((scope): StudioAction => ({
      id: `studio.make.replay.${scope}`,
      title: scope === "this" ? "Replay this step" : scope === "from" ? "Replay from here" : "Replay all",
      sentence: scope === "this" ? "Replay this step" : scope === "from" ? "Replay from here" : "Replay all",
      description:
        "Replays saved steps through the editor's local stub, as tries to keep or let go. Earlier files and notes stay as they were.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        openMake(null);
        await startReplay(scope);
      },
    })),
    {
      id: "studio.make.open",
      title: "Make a file the game needs",
      sentence: "Make a picture, a sheet or a sound",
      description:
        "Opens Assets › Make: the kinds a game needs, the ask for the thing picked in the game, and the connections that make that kind. Argument: { kind }, optional: sheets, pictures, sounds, …",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["make", "generate", "picture", "sheet", "sound", "stub"],
      run: async ({ arg }) => {
        openMake(kindOf(record(arg)?.kind));
        await readConnections();
      },
    },
    {
      id: "studio.make.ask",
      title: "Ask for tries of a file",
      description:
        "Asks the connection that makes the kind for tries, as Make's button does: nothing is written until one is kept, and each try is seen in the running game when the picked thing names its picture. Argument: { kind, words, tries (1 to 4), like (a picture of the game's own, its path) }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const { replay, asking, keeping } = useMake.getState();
        if (replay || asking || keeping) return;
        const said = record(arg);
        openMake(kindOf(said?.kind));
        const words = typeof said?.words === "string" ? said.words : useMake.getState().words;
        const tries = typeof said?.tries === "number" ? Math.max(1, Math.min(4, Math.round(said.tries))) : undefined;
        const like = typeof said?.like === "string" ? said.like : undefined;
        useMake.setState({ words, ...(tries ? { tries } : {}), ...(like !== undefined ? { like } : {}) });
        if (!useMake.getState().connections) await readConnections();
        if (words.trim()) await askTries();
      },
    },
    {
      id: "studio.make.pick",
      title: "Pick a try",
      description: "Picks one of the tries Make answered, by its letter or number. Argument: { letter } or { n }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const said = record(arg);
        const made = useMake.getState().made ?? [];
        const one =
          typeof said?.n === "number"
            ? made.find((t) => t.n === said.n)
            : made.find((t) => t.letter === String(said?.letter ?? arg ?? "").toUpperCase());
        if (one) await pickTry(one.n);
      },
    },
    {
      id: "studio.make.keep",
      title: "Keep the picked try",
      sentence: "Keep the picked try in the game",
      description:
        "Puts the picked try into the game, on trial, with its source note beside it: one step Undo takes away. Argument: { letter }, optional: the try to pick first.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        const letter = record(arg)?.letter;
        const one = (useMake.getState().made ?? []).find((t) => t.letter === String(letter ?? "").toUpperCase());
        // Picked only to be kept: it is not made live first.
        if (one) useMake.setState({ picked: one.n });
        await keepTry(pickedName());
      },
    },
    {
      id: "studio.make.drop",
      title: "Not these tries",
      description: "Lets Make's tries go; nothing was written.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: () => dropTries(),
    },
    {
      id: "studio.make.hand.choose",
      title: "Choose a file you made",
      sentence: "Bring a file you made into Make",
      description:
        "Make by hand: a file of the kind Make is on, from this computer, brought into the game with a note that says it is yours (one undo step), and shown as it came: a sheet sliced by the gaps between its frames, its colours checked against the game's. With no argument, asks which. Argument: { path }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["make", "hand", "file", "import"],
      run: async ({ arg }) => {
        openMake(null);
        const path = record(arg)?.path;
        await chooseFile(typeof path === "string" ? [path] : undefined);
      },
    },
    {
      id: "studio.make.hand.draw",
      title: "Draw it here",
      sentence: "Draw a picture or a sheet in Make",
      description:
        "Make by hand: a blank board at the ask's cell size, a cell a frame, in the game's own colours. Done brings it into the game.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["make", "hand", "draw", "pixel", "sheet"],
      run: () => {
        openMake(null);
        startDrawing();
      },
    },
    {
      id: "studio.make.hand.record",
      title: "Record a sound from the microphone",
      sentence: "Record a sound from the microphone",
      description:
        "Make by hand: starts recording, and again stops it; the sound comes into the game with its silence trimmed.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["make", "hand", "record", "microphone", "sound"],
      run: async () => {
        // Music and voices are recorded as sounds are: Make stays on them.
        openMake(fileKindOf(useMake.getState().kind) === "sound" ? null : "sound");
        if (useHand.getState().recording) stopRecording();
        else await startRecording();
      },
    },
    {
      id: "studio.make.hand.drop",
      title: "Put the drawing down",
      description: "Lets the drawing or the recording go; nothing is written.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: () => dropHand(),
    },
    {
      id: "studio.make.credits",
      title: "Show the credits for export",
      sentence: "Show the game's credits",
      description:
        "Opens Assets › Sources with the credits for export beside it: a line a file, who made it and its licence, from the engine's own notes.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["credits", "licence", "sources", "export"],
      run: () => {
        useDock.setState({ panel: "assets" });
        showCredits(true);
      },
    },
  ];
}
