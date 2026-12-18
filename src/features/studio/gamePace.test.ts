import { describe, expect, it } from "vitest";
import type { PictureTime } from "./frames";
import { gameBehind, paceOf, picturesBehind } from "./gamePace";

/** Pictures a second over `seconds`, each showing the step the game stood at. */
function pictures(perSecond: number, stepsPerSecond: number, seconds: number, parts: Partial<PictureTime> = {}) {
  const out: PictureTime[] = [];
  for (let i = 0; i <= perSecond * seconds; i++) {
    const at = (i * 1000) / perSecond;
    out.push({
      step: Math.round((at / 1000) * stepsPerSecond),
      at,
      engine: 3,
      sent: 9,
      waiting: 4,
      decoded: 7,
      ...parts,
    });
  }
  return out;
}

describe("the game's pace, counted here", () => {
  it("tells pictures behind from the game behind", () => {
    const slowWindow = paceOf(pictures(41, 60, 10), 1, 60)!;
    expect(Math.round(slowWindow.pictures)).toBe(41);
    expect(Math.round(slowWindow.steps)).toBe(60);
    expect(picturesBehind(slowWindow)).toBe(true);
    expect(gameBehind(slowWindow)).toBe(false);

    const late = paceOf(pictures(41, 41, 10), 1, 60)!;
    expect(gameBehind(late)).toBe(true);
    expect(picturesBehind(late)).toBe(false);

    const fine = paceOf(pictures(60, 60, 10), 1, 60)!;
    expect(gameBehind(fine) || picturesBehind(fine)).toBe(false);
  });

  it("asks of the game what its speed and the pictures asked for say", () => {
    // At half speed thirty steps a second is all of them.
    expect(gameBehind(paceOf(pictures(30, 30, 10), 0.5, 60)!)).toBe(false);
    // Thirty pictures a second asked, thirty shown.
    expect(picturesBehind(paceOf(pictures(30, 60, 10), 1, 30)!)).toBe(false);
  });

  it("says each part's median, their sum, and what the slowest pictures went to", () => {
    const shown = pictures(41, 60, 10);
    shown[100] = { ...shown[100]!, sent: 30 };
    const pace = paceOf(shown, 1, 60)!;
    expect(pace.parts).toEqual({ engine: 3, sent: 9, waiting: 4, decoded: 7 });
    expect(pace.total).toBe(23);
    expect(pace.slowest[0]).toEqual({ step: shown[100]!.step, ms: 44, most: "sent" });
  });

  it("says nothing of less than two seconds", () => {
    expect(paceOf(pictures(41, 60, 1), 1, 60)).toBeNull();
    expect(paceOf([], 1, 60)).toBeNull();
  });

  it("counts the steps played since a jump back (a lap of Loop, a going back), never across it", () => {
    // Three seconds at sixty steps a second, then the run starts again from step 0.
    const lap = (after: number) => {
      const before = pictures(41, 60, 3);
      const end = before.at(-1)!;
      const again = pictures(41, 60, after).map((p) => ({ ...p, at: p.at + end.at + 24 }));
      return [...before, ...again];
    };
    // Just after the jump there is not yet a window to count: nothing is said, never "behind".
    expect(paceOf(lap(1), 1, 60)).toBeNull();
    // A whole window after it: sixty steps a second, as played.
    const counted = paceOf(lap(2.5), 1, 60)!;
    expect(Math.round(counted.steps)).toBe(60);
    expect(gameBehind(counted)).toBe(false);
    // Gone back while playing (from step 1,800 to 600): the same.
    const back = [...pictures(41, 60, 3).map((p) => ({ ...p, step: p.step + 1800 }))];
    const end = back.at(-1)!;
    const on = pictures(41, 60, 2.5).map((p) => ({ ...p, step: p.step + 600, at: p.at + end.at + 24 }));
    expect(Math.round(paceOf([...back, ...on], 1, 60)!.steps)).toBe(60);
  });
});
