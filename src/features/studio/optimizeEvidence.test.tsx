/** Profiler cards keep the recorded engine verdict and missing evidence intact. */
import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import real from "../../../e2e/fixtures/studio/engine-answers-r358.json";
import levers from "../../../e2e/fixtures/studio/optimize-embers-r342.json";
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));
import { VerdictCard } from "./OptimizeLevers";
import { leversOf, verdictOf } from "./optimize";
import { summaryOf } from "./frameProfile";

afterEach(cleanup);

it("shows within_noise without turning its ratio into a speed claim", () => {
  render(<VerdictCard verdict={verdictOf("slower", JSON.stringify(real.optimizeRejected))!} />);
  expect(screen.getByTestId("studio-optimize-verdict").textContent).toContain("within the noise");
  expect(screen.getByTestId("studio-optimize-verdict").textContent).not.toContain("%");
});

it("shows the recorded accepted timing only with its engine verdict", () => {
  render(<VerdictCard verdict={verdictOf("thrift", JSON.stringify(real.optimizeAccepted))!} />);
  expect(screen.getByTestId("studio-optimize-verdict").textContent).toContain("90.4 % faster at the median step");
});

it("does not infer a timing verdict from a ratio when the engine omits its word", () => {
  const answer = structuredClone(real.optimizeAccepted);
  const timed = answer.ab.timed as Partial<typeof answer.ab.timed>;
  delete timed.verdict;
  render(<VerdictCard verdict={verdictOf("thrift", JSON.stringify(answer))!} />);
  expect(screen.getByTestId("studio-optimize-verdict").textContent).not.toContain("%");
});

it("keeps missing lever evidence unknown instead of calling it zero or unchanged", () => {
  const answer = structuredClone(levers["optimize.levers"]);
  const lever = answer.levers[0]! as Partial<(typeof answer.levers)[number]>;
  delete lever.score;
  delete lever.picture;
  expect(leversOf(JSON.stringify(answer))[0]).toMatchObject({ score: null, picture: null });
});

it("keeps the recorded summary's unavailable card time and busy machine explanation", () => {
  const summary = summaryOf(JSON.stringify(real.summary))!;
  expect(summary).toMatchObject({
    frames: 5,
    bound: "cpu",
    medianMs: 7.149,
    gpuMs: null,
    presentMs: null,
    gpuUnavailable: real.summary.gpu_unavailable,
    load: real.summary.load,
  });
  expect(summary.busy).toContain("a slow step may be the machine's, not the game's");
  expect(summary.text).toContain("the graphics card's time is not known");
});
