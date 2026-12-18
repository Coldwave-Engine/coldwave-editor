import { describe, expect, it } from "vitest";
import type { EngineEvent } from "./ipc";
import { playedBytes, readPlayed } from "./enginePlayed";

const frame = { kind: "frame", step: 7, width: 2, height: 1, png: "iVBORw0KGgo=", ms: 3, sentAt: 1 } as EngineEvent;

describe("a playing game's messages", () => {
  it("carry the picture as its PNG's bytes after the header, and the header without them", () => {
    const { event, picture } = readPlayed(playedBytes(frame));
    expect(event).toEqual({ ...frame, png: "" });
    expect([...picture!]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("carry no picture for one the same as the last, or for a stop", () => {
    expect(readPlayed(playedBytes({ ...frame, png: "", same: true } as EngineEvent)).picture).toBeNull();
    const stopped = { kind: "stopped", message: "E0302", problem: null } as EngineEvent;
    expect(readPlayed(playedBytes(stopped))).toEqual({ event: stopped, picture: null });
  });

  it("read the same from the list of numbers a remote host's server sends", () => {
    const numbers = [...new Uint8Array(playedBytes(frame))];
    expect(readPlayed(numbers)).toEqual(readPlayed(playedBytes(frame)));
  });
});
