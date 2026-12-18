import { afterEach, describe, expect, it } from "vitest";
import { gameContext } from "./layout";
import { useStudio } from "./store";
import { useTrial } from "./trial";

const studio = useStudio.getState();
const trial = useTrial.getState();

afterEach(() => {
  useStudio.setState(studio);
  useTrial.setState(trial);
});

describe("what an agent that carries a conversation on is told of the game", () => {
  it("names the game, what is on trial, what was decided and the thing picked", () => {
    useStudio.setState({
      project: "/games/pong/game.toml",
      selection: "7",
      entities: [{ id: "7", name: "ball" }] as never,
    });
    useTrial.setState({
      changes: [{ path: "pong.luau", kind: "changed" }] as never,
      decisions: [
        { id: 1, step: 10, at: 1, kind: "kept", files: ["court.toml"] },
        { id: 2, step: 20, at: 2, kind: "putBack", files: ["pong.luau"] },
      ],
    });
    expect(gameContext()).toBe(
      [
        "The game: /games/pong/game.toml",
        "On trial (changed on disk, not yet kept): pong.luau",
        "Decided lately, oldest first:",
        "- kept: court.toml",
        "- rejected and put back: pong.luau",
        "Picked in the game: ball",
      ].join("\n"),
    );
  });

  it("says so when nothing is on trial", () => {
    useStudio.setState({ project: "/games/pong/game.toml", selection: null });
    useTrial.setState({ changes: [], decisions: [] });
    expect(gameContext()).toBe(
      "The game: /games/pong/game.toml\nNothing is on trial: the files on disk are the kept game.",
    );
  });
});
