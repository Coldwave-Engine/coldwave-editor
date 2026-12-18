import { beforeEach, describe, expect, it } from "vitest";
import { useAccepted } from "./acceptStep";
import { useArrangement } from "./arrangement";
import { useDock } from "./dock";
import { installFreshGame } from "./freshGame";
import { useGameTest } from "./gameTest";
import { useTool } from "./handles";
import { happened, useSaying } from "./saying";
import { useSaves } from "./saves";
import { useScriptState } from "./scriptState";
import { detectProject, useStudio } from "./store";
import { useWatch } from "./watch";
import { renderHook } from "@testing-library/react";

describe("another game opened starts clean", () => {
  beforeEach(() => installFreshGame());

  it("lets go of the panel, the tool, the layout, the dock's sentence and what was read of the game before", async () => {
    useDock.setState({ panel: "state" });
    useTool.setState({ tool: "scale" });
    useArrangement.setState({ arrangement: "animation" });
    useGameTest.setState({ picked: "tests/jump.toml", failure: "could not run" });
    useAccepted.setState({ step: 3, run: "demo.toml", shots: 2 });
    useScriptState.setState({ said: { step: 4 } as never, open: { a: true } });
    useSaves.setState({ changed: ["settings"], problem: "no" });
    useWatch.setState({ watched: { name: "plate", field: "x" } as never });
    happened({ key: "gone:plate", what: "plate is not in road" });
    useStudio.setState({ project: "/games/ballast/game.toml", selection: "e1.0" });

    await detectProject(null);

    expect(useDock.getState().panel).toBeNull();
    expect(useTool.getState().tool).toBe("move");
    expect(useArrangement.getState().arrangement).toBe("game");
    expect(useGameTest.getState()).toMatchObject({ result: null, failure: null, picked: null, running: false });
    expect(useAccepted.getState().step).toBeNull();
    expect(useScriptState.getState()).toMatchObject({ said: null, before: null, problem: null, open: {} });
    expect(useSaves.getState()).toMatchObject({ saves: null, changed: [], problem: null });
    expect(useWatch.getState().watched).toBeNull();
    expect(useStudio.getState().selection).toBeNull();
    expect(renderHook(() => useSaying()).result.current).toBeNull();
  });
});
