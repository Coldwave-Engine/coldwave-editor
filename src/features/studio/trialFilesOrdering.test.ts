import { afterEach, expect, it, vi } from "vitest";
import { create } from "zustand";

vi.mock("./trial", () => ({
  useTrial: create(() => ({ changes: [] as { path: string }[], undo: 0, redo: 0 })),
  keepChange: vi.fn(),
  noteDecided: vi.fn(),
  refreshSteps: vi.fn(),
  refreshTrial: vi.fn(),
}));
vi.mock("./door", () => ({
  trialText: vi.fn(),
  trialCounts: vi.fn(async () => []),
  steps: vi.fn(async () => []),
  nextUndo: vi.fn(async () => null),
  countsText: vi.fn(),
  keepFiles: vi.fn(),
  putBackFiles: vi.fn(),
}));
import { steps, nextUndo, trialText } from "./door";
import { useTrial } from "./trial";
import { toggleFile, useTrialFiles, watchTrialFiles } from "./trialFiles";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const flush = async () => {
  // oxlint-disable-next-line no-await-in-loop -- drains the microtask queue one turn at a time
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const text = (after: string) => ({
  path: "a",
  text: true,
  before: "old",
  after,
  added: 1,
  removed: 1,
  kind: "changed" as const,
});
const step = (n: number) => ({ step: n, kind: "kept", files: ["a"], undone: false, fromTop: 0, what: null });
let stop = () => {};
afterEach(() => {
  stop();
  useTrial.setState({ changes: [] });
  vi.clearAllMocks();
});

it("keeps the newest text when a folded file is reopened before its old reply arrives", async () => {
  stop = watchTrialFiles();
  const old = deferred<ReturnType<typeof text>>();
  vi.mocked(trialText).mockReturnValueOnce(old.promise).mockResolvedValueOnce(text("new"));
  toggleFile("a");
  toggleFile("a");
  toggleFile("a");
  await flush();
  old.resolve(text("stale"));
  await flush();
  expect(useTrialFiles.getState().texts.a).toMatchObject({ said: { after: "new" } });
});

it("does not let an old game's text replace the reopened game's text", async () => {
  stop = watchTrialFiles();
  const old = deferred<ReturnType<typeof text>>();
  vi.mocked(trialText).mockReturnValueOnce(old.promise).mockResolvedValueOnce(text("new game"));
  toggleFile("a");
  stop();
  stop = watchTrialFiles();
  toggleFile("a");
  await flush();
  old.resolve(text("old game"));
  await flush();
  expect(useTrialFiles.getState().texts.a).toMatchObject({ said: { after: "new game" } });
});

it("keeps the latest top and noted list when concurrent reads finish backwards", async () => {
  stop = watchTrialFiles();
  const old = deferred<Awaited<ReturnType<typeof steps>>>();
  const oldTop = deferred<Awaited<ReturnType<typeof nextUndo>>>();
  vi.mocked(steps)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce([step(2)]);
  vi.mocked(nextUndo)
    .mockReturnValueOnce(oldTop.promise)
    .mockResolvedValueOnce({ kind: "kept", files: ["a"], step: 2, undo: 2, what: null });
  useTrial.setState({ undo: 1 });
  useTrial.setState({ undo: 2 });
  await flush();
  old.resolve([step(1)]);
  oldTop.resolve(null);
  await flush();
  expect(useTrialFiles.getState()).toMatchObject({ noted: [step(2)], top: { kind: "kept" } });
});

it("keeps the trial's baseline without replacing a newer top's list", async () => {
  stop = watchTrialFiles();
  const baseline = deferred<Awaited<ReturnType<typeof steps>>>();
  vi.mocked(steps)
    .mockResolvedValueOnce([step(1)])
    .mockReturnValueOnce(baseline.promise)
    .mockResolvedValueOnce([step(2)]);
  useTrial.setState({ changes: [{ path: "a" }] as never });
  await flush();
  useTrial.setState({ undo: 3 });
  await flush();
  baseline.resolve([step(1)]);
  await flush();
  expect(useTrialFiles.getState()).toMatchObject({ since: 1, noted: [step(2)] });
});

it("ignores top and baseline replies after teardown", async () => {
  stop = watchTrialFiles();
  const old = deferred<Awaited<ReturnType<typeof steps>>>();
  vi.mocked(steps).mockReturnValueOnce(old.promise).mockReturnValueOnce(old.promise);
  useTrial.setState({ changes: [{ path: "a" }] as never });
  stop();
  old.resolve([step(9)]);
  await flush();
  expect(useTrialFiles.getState()).toMatchObject({ since: 0, noted: [], top: null });
});
