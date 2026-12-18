/**
 * The levers the engine ranks and its verdict on a copy, against answers recorded from the
 * engine (r342) on Embers, and the question the agent is asked, with the engine's answers it
 * rests on and how its change is held.
 */
import { describe, expect, it, vi } from "vitest";
import real from "../../../e2e/fixtures/studio/engine-answers-r358.json";
import recorded from "../../../e2e/fixtures/studio/optimize-embers-r342.json";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));

import { askText, sharedAsk } from "./profilerAsk";
import { leversOf, noteVerdict, useOptimize, verdictOf } from "./optimize";

const said = (answer: unknown) => JSON.stringify(answer);

describe("what to try", () => {
  it("reads the levers as the engine ranks them, each with how and whether it may change a picture", () => {
    const levers = leversOf(said(recorded["optimize.levers"]));
    expect(levers[0]).toMatchObject({
      name: "cull back faces and use the files' samplers",
      picture: "same",
      score: 0.161,
    });
    expect(levers[0]!.how).toMatch(/^\[render\] cull = true/);
    expect(levers[1]).toMatchObject({ name: "levels of detail and a far cut", picture: "trade" });
    expect(leversOf("not json")).toEqual([]);
  });

  it("reads a copy's verdict: an unchanged copy plays the same game and is rejected, not faster beyond the noise", () => {
    const verdict = verdictOf("quieter", said(real.optimizeRejected))!;
    expect(verdict).toMatchObject({
      copy: "quieter",
      verdict: "rejected",
      why: "the same game, but not faster beyond the noise by time.",
      passes: true,
      identical: true,
      ratio: 0.995,
      timed: "within_noise",
    });
    expect(verdict.testLine).toBe("differs from the game as served nowhere; 2124 steps, 2 shots");
    expect(verdictOf("quieter", said({ verdict: "maybe" }))).toBeNull();
  });

  it("keeps the verdict on its copy, whoever asked for it", () => {
    noteVerdict("quieter", said(real.optimizeRejected));
    expect(useOptimize.getState().verdicts.quieter).toMatchObject({ verdict: "rejected" });
  });
});

describe("asking the agent", () => {
  it("opens with the question, the step, the engine's answers attached and how its change is held", () => {
    const text = askText({
      about: "Why did frame 1019 take 556.3 ms?",
      step: 763,
      answers: [{ asked: "profile.spikes record of this spike", answer: { frame: 1019, cause: "game_work" } }],
    });
    expect(text).toMatch(/^Why did frame 1019 take 556\.3 ms\?/);
    expect(text).toContain("It is about step 763");
    expect(text).toContain('"cause": "game_work"');
    expect(text).toContain("optimize.try {copy}");
  });

  it("cuts an answer too long to attach, and says so", () => {
    const text = askText({
      about: "Why?",
      step: null,
      answers: [{ asked: "profile.flame", answer: "x".repeat(9000) }],
    });
    expect(text).toContain("(cut; ask the engine again for the whole)");
    expect(text.length).toBeLessThan(5000);
    expect(text).not.toContain("It is about step");
  });
});

describe("the editor's one way to ask the agent", () => {
  it("is given the words with how the change is held, the step, the line and the engine's answers as one thing said", () => {
    const shared = sharedAsk({
      about: "demo.luau:216 does 81 units of script work a step. Why, and how can it do less?",
      step: 900,
      at: "demo.luau:216",
      answers: [
        { asked: "profile.flame work node", answer: { name: "demo.luau:216", total: 81 } },
        { asked: "profile.flame text", answer: "151 steps." },
      ],
    });
    expect(shared.words).toMatch(/^demo\.luau:216 does 81 units .* optimize\.try \{copy\}/);
    expect(shared).toMatchObject({ step: 900, at: "demo.luau:216" });
    expect(shared.said!.label).toBe("The engine's answers");
    expect(shared.said!.text).toContain("profile.flame work node:");
    expect(shared.said!.text).toContain("profile.flame text:\n151 steps.");
    // A stretch, at no line: neither is said.
    const bare = sharedAsk({ about: "Make it faster.", step: null, answers: [] });
    expect(bare).toEqual({ words: expect.stringMatching(/^Make it faster\. Make the change/) });
  });
});
