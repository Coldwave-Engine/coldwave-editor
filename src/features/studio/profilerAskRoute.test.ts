/**
 * The Profiler's questions go by the editor's one way to ask the agent when it is there
 * (`studio.agent.ask`), else by the conversation's own task; and a verdict the conversation
 * hands over (`studio.profiler.noteVerdict`) stands on the Profiler's card of its copy.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import recorded from "../../../e2e/fixtures/studio/engine-answers-r358.json";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));
const asked = vi.fn();
const told = vi.fn(async (_text: string) => true);
vi.mock("./actions", () => ({ tellAgent: (text: string) => told(text), composerInHand: () => {} }));

import { executeAction, registerAction } from "@/platform/actions";
import { useOptimize } from "./optimize";
import { optimizeActions } from "./optimizeActions";
import { askTheAgent } from "./profilerAsk";

const ask = { about: "Why did frame 1019 take 556.3 ms?", step: 763, at: null, answers: [] };

afterEach(() => {
  asked.mockReset();
  told.mockClear();
});

describe("asking from the Profiler", () => {
  it("goes by the conversation's own task while the editor's one way is not there", async () => {
    await askTheAgent(ask);
    expect(told).toHaveBeenCalledOnce();
    expect(told.mock.calls[0]![0]).toMatch(/^Why did frame 1019 take 556\.3 ms\?/);
  });

  it("goes by studio.agent.ask once it is there, and nothing else", async () => {
    const off = registerAction({
      id: "studio.agent.ask",
      title: "Ask the agent about this",
      run: ({ arg }) => asked(arg),
    });
    await askTheAgent(ask);
    expect(asked).toHaveBeenCalledWith(
      expect.objectContaining({ step: 763, words: expect.stringMatching(/^Why did frame 1019/) }),
    );
    expect(told).not.toHaveBeenCalled();
    off();
  });
});

describe("a verdict handed over by the conversation", () => {
  it("stands on the copy's card, the answer as the engine gave it", async () => {
    // Run here with no game open: the condition a game gives it is the window's, not this test's.
    for (const action of optimizeActions()) registerAction({ ...action, when: undefined });
    await executeAction("studio.profiler.noteVerdict", { copy: "quieter", answer: recorded.optimizeRejected });
    expect(useOptimize.getState().verdicts.quieter).toMatchObject({
      verdict: "rejected",
      identical: true,
      timed: "within_noise",
    });
  });
});
