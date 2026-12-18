import { beforeEach, describe, expect, it, vi } from "vitest";
import { gamePicture, keepGamePicture, PICTURES_KEPT } from "./gamePictures";

function canvas(width = 960, height = 540): HTMLCanvasElement {
  const el = document.createElement("canvas");
  el.width = width;
  el.height = height;
  return el;
}

beforeEach(() => {
  localStorage.clear();
  const drawn: { width: number; height: number }[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      drawImage: () => drawn.push({ width: this.width, height: this.height }),
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    return `data:image/png;base64,${this.width}x${this.height}`;
  });
});

describe("the last picture of each game", () => {
  it("is kept small, by the game's folder", () => {
    expect(gamePicture("/games/cinder")).toBeNull();
    keepGamePicture("/games/cinder", canvas());
    expect(gamePicture("/games/cinder")).toBe("data:image/png;base64,480x270");
    // A small game is not made bigger.
    keepGamePicture("/games/tiny", canvas(320, 180));
    expect(gamePicture("/games/tiny")).toBe("data:image/png;base64,320x180");
  });

  it("forgets the game written longest ago once there are too many", () => {
    for (let n = 0; n <= PICTURES_KEPT; n++) keepGamePicture(`/games/${n}`, canvas());
    expect(gamePicture("/games/0")).toBeNull();
    expect(gamePicture("/games/1")).not.toBeNull();
    // Writing a game again makes it the newest.
    keepGamePicture("/games/1", canvas());
    keepGamePicture("/games/next", canvas());
    expect(gamePicture("/games/1")).not.toBeNull();
    expect(gamePicture("/games/2")).toBeNull();
  });

  it("is nothing rather than an error when the store holds something else or is full", () => {
    localStorage.setItem("coldwave.picture:/games/odd", "not a picture");
    localStorage.setItem("coldwave.pictures", "{broken");
    expect(gamePicture("/games/odd")).toBeNull();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(() => keepGamePicture("/games/cinder", canvas())).not.toThrow();
    expect(() => keepGamePicture("/games/empty", canvas(0, 0))).not.toThrow();
  });
});
