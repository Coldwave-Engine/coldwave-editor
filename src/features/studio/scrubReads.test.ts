/**
 * What follows a moment's picture: a seek's answer brings the picture, which is not drawn a
 * second time; a drag asks for its next moment before the lists of the one shown, and reads
 * those once the pointer rests.
 */
import { beforeEach, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ asked: [] as string[], generation: 0, queue: Promise.resolve() }));
const answer = (what: string, step = 0) => {
  engine.asked.push(what);
  return Promise.resolve({ step, width: 2, height: 1, png: "", ms: 1 });
};
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineSeek: (step: number) => answer("seek", step),
    engineScrub: (step: number) => answer(`scrub ${step}`, step),
    engineProfile: () => answer("profile"),
    engineWindsQuickly: () => Promise.resolve(true),
  },
  call: (asked: unknown) => asked,
  isTauri: () => false,
}));
vi.mock("./loop", () => ({ forgetKeysLine: vi.fn() }));
vi.mock("./ahead", () => ({ keepAhead: vi.fn() }));
vi.mock("./frames", () => ({ offerFrame: vi.fn() }));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  const useStudio = create(() => ({ phase: "ready", step: 5, playing: false, seeking: false }));
  const read = (what: string) => async () => void engine.asked.push(what);
  return {
    useStudio,
    capture: vi.fn(read("capture")),
    refreshGame: vi.fn(async (pictured?: boolean) => void engine.asked.push(pictured ? "lists" : "capture and lists")),
    refreshEntities: vi.fn(read("things")),
    refreshSelection: vi.fn(read("values")),
    pause: vi.fn(),
    game: {
      generation: () => engine.generation,
      set: useStudio.setState,
      fine: {},
      notPlaying: { playing: false },
      inOrder: (run: () => Promise<void>) => (engine.queue = engine.queue.then(run, run)),
      showFrame: vi.fn(),
      readPause: vi.fn(),
      fail: vi.fn(),
    },
  };
});
import { endScrub, resetScrub, scrubTo, seekTo } from "./scrub";
import { useStudio } from "./store";

beforeEach(() => {
  engine.asked = [];
  resetScrub();
  useStudio.setState({ step: 5, seeking: false });
});

it("a seek's picture is the one shown: the lists follow, and nothing is drawn again", async () => {
  await seekTo(2);
  expect(engine.asked).toEqual(["seek", "profile", "lists"]);
});

it("a drag asks for its next moment before the lists of the last, and reads them once it rests", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  scrubTo(4);
  scrubTo(3);
  // The clock moves on past the pace: the next moment is asked as soon as the first is shown.
  now.mockReturnValue(1000);
  await vi.waitFor(() => expect(engine.asked).toContain("scrub 3"));
  await vi.waitFor(() => expect(engine.asked).toContain("values"));
  expect(engine.asked).toEqual(["scrub 4", "scrub 3", "things", "values"]);
  now.mockRestore();
  engine.asked = [];
  await endScrub(3);
  expect(engine.asked).toEqual(["seek", "profile", "lists"]);
});
