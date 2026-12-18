import { describe, expect, it } from "vitest";
import { copyThings, looksOf } from "./partyLook";
import type { PartyRow } from "./party";

const row = (hand: number | null, who: string, state: PartyRow["state"]): PartyRow => ({
  key: who,
  who,
  kind: "agent",
  state,
  asked: null,
  last: null,
  minutes: null,
  seconds: null,
  proof: null,
  task: hand === null ? null : `t${hand}`,
  hand,
});

describe("how a hand looks in the Party", () => {
  it("is its tone, state and conversation, for the hands in the game", () => {
    const looks = looksOf(
      [row(2, "Claude", "working"), row(3, "Codex", "needsYou"), row(null, "Cursor", "idle")],
      new Map([
        [2, "blu"],
        [3, "ag2"],
      ]),
    );
    expect([...looks.keys()]).toEqual([2, 3]);
    expect(looks.get(3)).toEqual({ tone: "ag2", state: "needsYou", task: "t3", who: "Codex" });
  });
  it("names the things a copy's change is about from the parts it says", () => {
    expect(copyThings({ says: ["bat.Transform.y", "bat.Body", "hero.Health", "state:bat.luau", "entities"] })).toEqual([
      "bat",
      "hero",
    ]);
    expect(copyThings({ says: undefined })).toEqual([]);
  });
});
