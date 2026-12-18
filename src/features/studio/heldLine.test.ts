import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { heldLine } from "./heldLine";
import { useStudio } from "./store";

const path = "/games/pong/pong.luau";
const text = "local a = 1\nlocal b = a * state.speed\nreturn b\n";

function held(file: string, picture: boolean) {
  useStudio.setState({
    phase: "ready",
    project: "/games/pong/game.toml",
    problem: "E0302 pong.luau line 2: attempt to perform arithmetic (mul) on nil and number",
    problemAt: "step",
    refusal: {
      file,
      line: 1,
      message: "E0302 pong.luau line 2: attempt to perform arithmetic (mul) on nil and number",
      code: "E0302",
      error: true,
      entity: null,
    },
    picture: picture ? ({ width: 8, height: 8 } as never) : null,
  });
}

function open() {
  const view = new EditorView({ state: EditorState.create({ doc: text, extensions: heldLine(path) }) });
  document.body.appendChild(view.dom);
  return view;
}

afterEach(() => {
  useStudio.setState({ problem: null, problemAt: null, refusal: null, picture: null });
  document.body.innerHTML = "";
});

describe("the line a held script stopped at", () => {
  it("says the engine's words at its end, in the code", () => {
    held(path, true);
    const view = open();
    const said = view.dom.querySelector(".cm-studio-held");
    expect(said?.textContent).toBe("attempt to perform arithmetic (mul) on nil and number.");
    expect(said?.closest(".cm-line")?.textContent).toContain("local b = a * state.speed");
    view.destroy();
  });

  it("says nothing in another file, nor for a game that has no picture to hold", () => {
    held("/games/pong/other.luau", true);
    const other = open();
    expect(other.dom.querySelector(".cm-studio-held")).toBeNull();
    other.destroy();
    held(path, false);
    const unheld = open();
    expect(unheld.dom.querySelector(".cm-studio-held")).toBeNull();
    unheld.destroy();
  });

  it("goes when the game goes on", async () => {
    held(path, true);
    const view = open();
    useStudio.setState({ problem: null, problemAt: null, refusal: null });
    await Promise.resolve();
    await Promise.resolve();
    expect(view.dom.querySelector(".cm-studio-held")).toBeNull();
    view.destroy();
  });
});
