/**
 * The engine answers one question at a time, and one about the whole picture costs it as much as
 * the world is large: in the app at load 55 (round eleven) a picked thing's handles asked it while
 * the list of 100,001 things was read, and the next page waited 6.2 s for its answer. A question
 * about the picture is asked once the list is read; counted, not timed.
 */
import { describe, expect, it, vi } from "vitest";

const asked = vi.hoisted(() => ({ boxes: 0 }));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: { engineBoxes: async () => (asked.boxes++, []) },
}));

const { drawnIn } = await import("./boxes");
const { listSoon, listing } = await import("./listPages");

/** Lets every promise that can settle now settle. */
const settled = () => new Promise((done) => setTimeout(done, 0));

describe("a question about the whole picture", () => {
  it("waits while the list of things is read, and is asked once it is", async () => {
    const one = listSoon();
    const two = listSoon();
    const drawn = drawnIn({ width: 960, height: 540 });
    await settled();
    expect(asked.boxes).toBe(0);
    one();
    // Ended twice: counted once.
    one();
    await settled();
    expect([listing(), asked.boxes]).toEqual([true, 0]);
    two();
    await drawn;
    expect([listing(), asked.boxes]).toEqual([false, 1]);
  });

  it("is asked at once when no list is being read", async () => {
    await drawnIn({ width: 960, height: 540 });
    expect(asked.boxes).toBe(2);
  });
});
