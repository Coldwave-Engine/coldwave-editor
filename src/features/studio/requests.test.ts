import { beforeEach, describe, expect, it } from "vitest";
import { decisionFor, useTrial } from "./trial";

describe("what came of a request", () => {
  beforeEach(() =>
    useTrial.setState({
      decisions: [
        { id: 1, step: 1260, at: 1500, kind: "kept", files: ["a.luau"] },
        { id: 2, step: 1900, at: 2500, kind: "putBack", files: ["a.luau"] },
        { id: 3, step: 1900, at: 2600, kind: "broughtBack", files: ["a.luau"] },
      ],
    }),
  );

  it("is the decision made between its sending and the next request's", () => {
    expect(decisionFor(1000, 2000)).toMatchObject({ kind: "kept", step: 1260 });
    expect(decisionFor(2000, 3000)).toMatchObject({ kind: "putBack" });
    expect(decisionFor(3000, null)).toBeUndefined();
    expect(decisionFor(null, null)).toBeUndefined();
  });

  it("is tied to the turn that made the change, however late and after however many requests it was decided", () => {
    // Asked at 10 s, the agent began 40 ms later; two more requests were sent before Keep at 95 s.
    useTrial.setState({
      decisions: [{ id: 1, step: 4000, at: 95_000, asked: 10_040, kind: "kept", files: ["a.luau"] }],
    });
    expect(decisionFor(10_000, 40_000)).toMatchObject({ kind: "kept", step: 4000 });
    expect(decisionFor(40_000, 90_000)).toBeUndefined();
    expect(decisionFor(90_000, null)).toBeUndefined();
  });

  it("takes a turn that began a moment before its request was stamped as that request's", () => {
    useTrial.setState({
      decisions: [{ id: 1, step: 10, at: 99_000, asked: 39_700, kind: "putBack", files: ["a.luau"] }],
    });
    expect(decisionFor(10_000, 40_000)).toBeUndefined();
    expect(decisionFor(40_000, 90_000)).toMatchObject({ kind: "putBack" });
  });
});
