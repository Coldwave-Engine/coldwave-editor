import { describe, expect, it } from "vitest";
import {
  actualSize,
  atWholeScale,
  FIT,
  framed,
  held,
  MOST_ZOOM,
  panned,
  wholeScale,
  zoomedAbout,
  zoomedWhole,
  zoomText,
  type Lens,
} from "./lens";

const fitted = { width: 800, height: 450 };

describe("looking closer at the paused game", () => {
  it("keeps the point under the pointer where it is", () => {
    // The point 100 px right of the centre: after zooming in twice it is still under the pointer.
    const lens = zoomedAbout(FIT, 2, 100, 50, fitted);
    expect(lens).toEqual({ zoom: 2, x: -100, y: -50 });
    // The picture point there before: (100 - 0) / 1 = 100; after: (100 - -100) / 2 = 100.
    expect((100 - lens.x) / lens.zoom).toBe(100);
  });

  it("never goes further out than the whole picture, nor closer than the limit", () => {
    expect(zoomedAbout(FIT, 0.5, 30, 30, fitted)).toEqual(FIT);
    expect(zoomedAbout({ zoom: 2, x: -100, y: 0 }, 0.5, 0, 0, fitted)).toEqual(FIT);
    expect(zoomedAbout(FIT, 1000, 0, 0, fitted).zoom).toBe(MOST_ZOOM);
  });

  it("moves about only as far as the picture reaches", () => {
    const close = { zoom: 2, x: 0, y: 0 };
    expect(panned(close, 100, -50, fitted)).toEqual({ zoom: 2, x: 100, y: -50 });
    // At twice the size it can move half its fitted size each way.
    expect(panned(close, 5000, -5000, fitted)).toEqual({ zoom: 2, x: 400, y: -225 });
    expect(held({ zoom: 1, x: 30, y: 30 }, fitted)).toEqual(FIT);
  });

  it("shows one game pixel on one screen pixel, and says how close it is", () => {
    const lens = actualSize(FIT, fitted, 960);
    expect(lens.zoom).toBeCloseTo(1.2);
    expect(zoomText(lens, fitted, 960)).toBe("100%");
    expect(zoomText(FIT, fitted, 960)).toBeNull();
    expect(zoomText({ zoom: 2.4, x: 0, y: 0 }, fitted, 960)).toBe("200%");
    // A game larger than its stage is already closer than fitted allows: it stays fitted.
    expect(actualSize(FIT, fitted, 400)).toEqual(FIT);
  });

  it("frames a thing in the middle at half the stage", () => {
    // A thing 10% wide and 20% tall, its centre at 25%, 50% of the picture.
    const lens = framed({ left: 20, top: 40, width: 10, height: 20 }, fitted, fitted);
    // 80 by 90 px fitted: the height decides, 0.5 * 450 / 90.
    expect(lens.zoom).toBeCloseTo(2.5);
    expect(lens.x).toBeCloseTo(500);
    expect(lens.y).toBeCloseTo(0);
    // A thing at the very edge is brought as near the middle as the picture's edge allows.
    const edge = framed({ left: 0, top: 0, width: 2, height: 2 }, fitted, fitted);
    expect(edge.x).toBeCloseTo((800 * (edge.zoom - 1)) / 2);
  });
});

describe("whole scales", () => {
  it("fits the picture at a whole number of screen pixels to the game's; a larger game, to the stage", () => {
    expect([3.7, 2, 1.09, 1, 0.89, 0.5].map(wholeScale)).toEqual([3, 2, 1, 1, 0.89, 0.5]);
    expect(wholeScale(0)).toBe(1);
  });

  it("zooms by the wheel or a pinch in steps that land on whole scales", () => {
    // A game 320 across, fitted at 2 (640 on the screen).
    const fitted = { width: 640, height: 360 };
    let lens: Lens = FIT;
    const scale = () => (fitted.width * lens.zoom) / 320;
    // Small steps of a pinch add up: nothing until they pass halfway to 3, then 3.
    lens = zoomedWhole(lens, 1.1, 0, 0, fitted, 320);
    expect(scale()).toBe(2);
    lens = zoomedWhole(lens, 1.2, 0, 0, fitted, 320);
    expect(scale()).toBe(3);
    lens = zoomedWhole(lens, 1.4, 0, 0, fitted, 320);
    expect(scale()).toBe(4);
    // Back out, never closer than the fit's own scale allows.
    lens = zoomedWhole(lens, 0.1, 0, 0, fitted, 320);
    expect(lens).toEqual(FIT);
  });

  it("frames a thing no closer than the whole scale under the one asked for", () => {
    const fitted = { width: 640, height: 360 };
    const at = atWholeScale({ zoom: 2.7, x: 27, y: -54 }, fitted, 320);
    expect((fitted.width * at.zoom) / 320).toBe(5);
    expect(at.zoom).toBe(2.5);
    expect([at.x, at.y]).toEqual([25, -50]);
  });
});
