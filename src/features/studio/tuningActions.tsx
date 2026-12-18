/**
 * The actions of the game's numbers: one set while the game runs, and "Write it". The card's
 * drag, its keys and its typed value run the first; the line under the numbers runs the second.
 * Each says what happened on the dock's line, as rest frame 4 does.
 */
import { tx } from "@/platform/i18n";
import type { StudioAction } from "./actions";
import { RUNNING_CONTEXT } from "./actions";
import { numberText } from "./gameSaid";
import { projectFileName } from "./gameFile";
import { happened } from "./saying";
import { refreshSteps } from "./trial";
import { setNumber, useTuning, writeNumbers } from "./tuning";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

export function tuningActions(): StudioAction[] {
  return [
    {
      id: "studio.tuning.set",
      title: "Set a tuning number while the game runs",
      description:
        "Sets a number of the game's [tuning] table in the running game: what a script reads as tuning.NAME from now on, with no reload. No file is written; the card marks the number and says what the project file has until it is written. A value outside the number's range, or a name the game does not have, is refused in the engine's words. Argument: { name, value }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const got = record(arg);
        const name = got?.name;
        const value = got?.value;
        if (typeof name !== "string" || typeof value !== "number") return;
        await setNumber(name, value);
        const { refused, values } = useTuning.getState();
        const now = values?.find((t) => t.name === name);
        if (refused?.name === name || !now) return;
        const said = numberText(now.value);
        // Rest frame 4's line: the value, the step it was set at, and what the project file has.
        const project = projectFileName() ?? "game.toml";
        const step = now.setAt;
        const file = now.file === null ? null : numberText(now.file);
        happened({
          key: `tuning:${name}:${said}`,
          what: (
            <>
              <b>tuning.{name}</b> {tx`is ${said}`}
              {step !== null && <> · {tx`set at step ${step}`}</>} ·{" "}
              {file !== null ? tx`${project} has ${file}` : tx`${name} is not yet in ${project}`}
            </>
          ),
        });
      },
    },
    {
      id: "studio.tuning.write",
      title: "Write the tuning numbers to the project file",
      sentence: "Write the tuning numbers as they run to the project file",
      description:
        "Writes every number of [tuning] that runs at another value than the project file has into the project file, changing only the numbers' own characters. One step of the undo stack: Undo puts the file back byte for byte, and the numbers keep running as set.",
      category: "Game",
      when: RUNNING_CONTEXT,
      keywords: ["tuning", "write it"],
      run: async () => {
        const wrote = await writeNumbers();
        await refreshSteps();
        if (!wrote || wrote.names.length === 0) return;
        const file = wrote.file;
        happened({
          key: `tuning:wrote:${wrote.names.join(",")}:${Date.now()}`,
          what: (
            <>
              <b>{tx`Wrote ${file}`}</b> · {tx("[tuning] as it runs")} · {tx("one undo step")}
            </>
          ),
        });
      },
    },
  ];
}
