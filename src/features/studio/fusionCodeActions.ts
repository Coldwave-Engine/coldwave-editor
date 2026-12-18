/**
 * The actions of the dock's Fusion panel (FusionCode.tsx): show it, pick a method in it, and
 * switch between the method's WebAssembly and its machine code.
 */
import type { StudioAction } from "./actions";
import { useDock } from "./dock";
import { pickClass, readFusionCode, setCodeView, useFusionCode } from "./fusionCodeStore";
import { PROJECT_CONTEXT } from "./model";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

export function fusionCodeActions(): StudioAction[] {
  return [
    {
      id: "studio.fusion.show",
      title: "Show the compiled code",
      sentence: "Show the code Fusion made of the game's C#",
      description:
        "Opens Fusion in the dock: each method Fusion compiled, beside its C#, as WebAssembly and as the machine code an export makes on this computer, with its size and what the engine says of its loops. Argument, when it is asked from a class: { file, class }, the script's absolute path and the class whose first method to pick.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: ({ arg }) => {
        const asked = record(arg);
        if (typeof asked?.file === "string" && typeof asked.class === "string") pickClass(asked.file, asked.class);
        useDock.setState({ panel: "fusion" });
        void readFusionCode();
      },
    },
    {
      id: "studio.fusion.pick",
      title: "Pick a method of the compiled code",
      sentence: "Show the code of a method",
      description:
        "Picks a method in Fusion's panel: its C#, its WebAssembly and its machine code. Argument: { file, method }, the script's absolute path (none for a method of the engine's library) and the engine's name of the method.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const asked = record(arg);
        if (!asked || typeof asked.method !== "string") return;
        useFusionCode.setState({
          picked: { file: typeof asked.file === "string" ? asked.file : null, method: asked.method },
        });
      },
    },
    {
      id: "studio.fusion.wasm",
      title: "Show the method's code for the web",
      sentence: "Show the WebAssembly Fusion made",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => setCodeView("wasm"),
    },
    {
      id: "studio.fusion.machine",
      title: "Show the method's machine code",
      sentence: "Show the machine code an export makes here",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => setCodeView("machine"),
    },
  ];
}
