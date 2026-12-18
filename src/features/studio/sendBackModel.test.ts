import { beforeEach, describe, expect, it } from "vitest";
import { lookingAt, sendBackText } from "./sendBackModel";
import { useStudio } from "./store";

describe("send back", () => {
  beforeEach(() => {
    useStudio.setState({ entities: [], selection: null, values: [], step: 131 });
  });

  it("says the reasons, the chips, and that the hand goes on from the moment", () => {
    const text = sendBackText(
      ["Too soon for a new player", "Too hard"],
      [
        { kind: "thing", text: "bat" },
        { kind: "moment", text: "step 131", step: 131 },
        { kind: "place", text: "x 412, y 200" },
      ],
      "copy",
    );
    expect(text).toBe(
      [
        "Sent back: Too soon for a new player. Too hard",
        "The thing: bat · The moment: step 131 · The place: x 412, y 200",
        "Nothing of your copy landed. Go on from step 131 in your copy.",
      ].join("\n"),
    );
  });

  it("a change on trial says it came off trial; with no reason or moment, the hand goes on where it is", () => {
    expect(sendBackText([], [], "trial")).toBe(
      "Sent back.\nYour change came off trial; nothing was kept. Go on in your copy.",
    );
  });

  it("looks at the picked thing, the game's step and its place; with nothing picked, the changed file", () => {
    expect(lookingAt("level.toml:40")).toEqual([
      { kind: "moment", text: "step 131", step: 131 },
      { kind: "place", text: "level.toml:40" },
    ]);
    useStudio.setState({
      entities: [{ id: "e1", name: "bat" } as never],
      selection: "e1",
      values: [
        {
          component: "Transform",
          fields: [
            { name: "x", value: { kind: "number", value: 412.4 } },
            { name: "y", value: { kind: "int", value: 200 } },
          ],
        } as never,
      ],
    });
    expect(lookingAt("level.toml:40").map((c) => c.text)).toEqual(["bat", "step 131", "x 412, y 200"]);
  });
});
