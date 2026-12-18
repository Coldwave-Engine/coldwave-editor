/** The cards read what frost r358 really answered (e2e/fixtures/studio/engine-answers-r358.json, which says how it was asked). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { answerJson, engineAnswer, nextAsk, nextLabel } from "./engineAnswers";

import { engineStepTitle } from "./engineSteps";

const tx = (s: string) => s;
const txt = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((out, s, i) => out + s + (i < values.length ? String(values[i]) : ""), "");
const REAL = JSON.parse(readFileSync("e2e/fixtures/studio/engine-answers-r358.json", "utf8")) as Record<string, object>;
const read = (tool: string, name: string, change = {}) => {
  const answer = engineAnswer(tool, JSON.stringify({ ...REAL[name], ...change }));
  if (!answer) throw new Error(`${name} did not read`);
  return answer;
};

describe("the engine's answers as cards", () => {
  it("reads the JSON as the tool's text carries it, fenced or not", () => {
    expect(answerJson('{"a":1}')).toEqual({ a: 1 });
    expect(answerJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(answerJson("no answer")).toBeNull();
    expect(answerJson(null)).toBeNull();
    expect(engineAnswer("world_get", JSON.stringify(REAL.proveFails))).toBeNull();
    expect(engineAnswer("optimize_try", '{"verdict":"maybe"}')).toBeNull();
  });

  it("a proof that fails: the run's ending before and after, the parts not said, the next calls in words", () => {
    const proof = read("change_prove", "proveFails");
    if (proof.kind !== "prove") throw new Error(proof.kind);
    expect([proof.passes, proof.played, proof.steps]).toEqual([false, true, 2124]);
    expect(proof.ending[0]).toEqual({ what: "Match.score0", thing: "match", was: "5", now: "1" });
    expect(proof.ending).toHaveLength(4);
    expect(proof.differs[1]).toEqual({ part: "paddle_0.Transform", first: 61 });
    expect(proof.next.map((n) => nextLabel(n, tx))).toEqual([
      "Prove it again, every part said",
      "Who wrote the first difference",
    ]);
    expect(nextAsk(proof.next[1]!, txt)).toEqual({
      words: "Find who wrote glow_0.Transform.y at step 61",
      thing: "glow_0",
      step: 61,
    });
    expect(nextAsk(proof.next[0]!, txt).words).toBe(
      "Prove it again, saying every part it changes: glow_0.Transform, paddle_0.Transform, ball.Ball, state:pong.luau. It must still end with Match.score0 5, Match.score1 1, Match.serve_to 1.",
    );
  });

  it("a proof where nothing differs: the runs were not played out beside each other, and nothing is claimed of that", () => {
    const proof = read("change_prove", "proveHoldsInCopy");
    if (proof.kind !== "prove") throw new Error(proof.kind);
    expect([proof.passes, proof.played, proof.copy, proof.signed]).toEqual([true, false, "slower", null]);
    expect(proof.test).toBe("differs from the game as served nowhere; 2124 steps, 2 shots");
  });

  it("profile.summary: what bounds the frame, its numbers, the largest costs at their lines", () => {
    const summary = read("profile_summary", "summary");
    expect(summary).toMatchObject({ kind: "summary", bound: "cpu", frames: 5, spikes: 0 });
    expect(summary.kind === "summary" && summary.top[0]).toMatchObject({ name: "step()", at: "pong.luau:260" });
    expect(summary.kind === "summary" && summary.gpuUnavailable).toContain("nothing is drawn");
  });

  it("optimize.try: the verdict, the copy, the work, and the engine's own word on the time", () => {
    expect(read("optimize_try", "optimizeAccepted")).toMatchObject({
      verdict: "accepted",
      copy: "thrift",
      timed: "faster",
      identical: true,
      work: [4901251, 101251],
    });
    expect(read("optimize_try", "optimizeRejected")).toMatchObject({
      verdict: "rejected",
      copy: "slower",
      timed: "within_noise",
    });
    // No trade was recorded: the accepted answer with the verdict changed.
    expect(read("optimize_try", "optimizeAccepted", { verdict: "trade" })).toMatchObject({ verdict: "trade" });
  });
});

it("does not call a failed recorded proof proved in the conversation step title", () => {
  expect(read("change_prove", "proveFails")).toMatchObject({ passes: false });
  expect(engineStepTitle("change_prove", tx)).toBe("Asked for proof of a change on the recorded run");
});
