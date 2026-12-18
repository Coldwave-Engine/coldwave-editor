import { describe, expect, it } from "vitest";
import { besideStage, FRAME, NARROW, narrowRoomOf, panelOf, roomOf } from "./room";

/** The page's width for a room: the words, the stage, the gap between them and the side margins. */
const used = (room: ReturnType<typeof roomOf>) => room.panel + room.meta + room.stage + 32 + 2 * 32;

describe("the start screen's room", () => {
  it("is the frame's before it is measured", () => {
    expect(roomOf(0, 0)).toEqual(FRAME);
  });

  it("gives the panel a game's conversation's width: 340, 420 from 1860 wide, 300 narrow", () => {
    expect([panelOf(1440), panelOf(1859), panelOf(1860), panelOf(NARROW)]).toEqual([340, 340, 420, 320]);
  });

  it("leaves the finished games and a row of your games whole: the stage is as tall as the height allows", () => {
    for (const [width, height] of [
      [1280, 764],
      [1440, 864],
      [1920, 1044],
    ] as const) {
      const room = roomOf(width, height);
      expect(room.narrow).toBe(false);
      expect((room.stage * 9) / 16).toBeLessThanOrEqual(height - besideStage(room.meta + 32 + room.stage) + 1);
      expect(used(room)).toBeLessThanOrEqual(width);
    }
  });

  it("stops the stage at the picture's own 1280, and never under 400", () => {
    expect(roomOf(3600, 2000).stage).toBe(1280);
    expect(roomOf(1210, 500).stage).toBe(400);
  });

  it("is one column at 1200 and under, the stage as wide as the page beside the panel", () => {
    expect(roomOf(NARROW, 800).narrow).toBe(true);
    expect(narrowRoomOf(900)).toEqual({ stage: 532, meta: 532, panel: 320, narrow: true });
  });
});
