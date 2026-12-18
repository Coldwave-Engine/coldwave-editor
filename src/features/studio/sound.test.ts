import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineSound } from "@/platform/ipc";

/** What was heard: each sound started, and each music track's element and what was done to it. */
const heard = vi.hoisted(() => ({
  started: [] as { name: string; rate: number; volume: number }[],
  tracks: [] as { url: string; playing: boolean }[],
  state: "suspended" as string,
  asked: [] as string[],
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineSound: async (name: string) => {
      heard.asked.push(name);
      return `data:audio/wav;base64,${name}`;
    },
  },
}));

/** Just enough of Web Audio to see what a speaker does. */
class Param {
  value = 1;
  cancelScheduledValues() {}
  setValueAtTime(v: number) {
    this.value = v;
  }
  linearRampToValueAtTime(v: number) {
    this.value = v;
  }
}
class Node {
  gain = new Param();
  pan = new Param();
  playbackRate = new Param();
  buffer: { name: string } | null = null;
  private into: Node | null = null;
  connect(next: Node) {
    this.into = next;
    return next;
  }
  start() {
    const gain = this.into?.gain.value ?? 1;
    heard.started.push({ name: this.buffer!.name, rate: this.playbackRate.value, volume: gain });
  }
}
class FakeContext {
  currentTime = 0;
  destination = new Node();
  get state() {
    return heard.state;
  }
  createGain = () => new Node();
  createStereoPanner = () => new Node();
  createBufferSource = () => new Node();
  createMediaElementSource = () => new Node();
  decodeAudioData = async (bytes: ArrayBuffer) => ({ name: new TextDecoder().decode(bytes) });
  resume = async () => void (heard.state = "running");
  suspend = async () => void (heard.state = "suspended");
  close = async () => {};
}
class FakeAudio {
  loop = false;
  playing = false;
  constructor(public url: string) {
    heard.tracks.push(this);
  }
  play = async () => void (this.playing = true);
  pause = () => void (this.playing = false);
}

import { act, fresh, installSound, setHearing, useHearing } from "./sound";
import { useStudio } from "./store";

const sound = (step: number, request: string, name: string | null = null, more: Partial<EngineSound> = {}) =>
  ({ step, request, name, volume: null, pitch: null, pan: null, seconds: null, ...more }) as EngineSound;
const settle = () => new Promise((r) => setTimeout(r, 0));

let off = () => {};
beforeEach(() => {
  Object.assign(heard, { started: [], tracks: [], state: "suspended", asked: [] });
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("fetch", async (url: string) => ({
    arrayBuffer: async () => new TextEncoder().encode(url.split(",")[1]).buffer,
  }));
  setHearing(true);
  useStudio.setState({ phase: "ready", project: "/games/pong/game.toml", playing: false, step: 0, sounds: [] });
  off = installSound();
});
afterEach(() => {
  off();
  vi.unstubAllGlobals();
});

describe("what is new in the list of requests", () => {
  it("is what came after the mark, also more of the marked step read again", () => {
    const one = [sound(3, "play", "a.wav"), sound(5, "play", "b.wav")];
    expect(fresh(one, { step: 0, count: 0 }, 5)).toMatchObject({ todo: one, mark: { step: 5, count: 1 } });
    const grown = [...one, sound(5, "play", "c.wav"), sound(7, "music", "m.wav")];
    expect(fresh(grown, { step: 5, count: 1 }, 7).todo.map((s) => s.name)).toEqual(["c.wav", "m.wav"]);
    expect(fresh(grown, { step: 7, count: 1 }, 7).todo).toEqual([]);
  });

  it("is nothing when the list went back: it is taken as done up to where the game stands", () => {
    const after = [sound(2, "music", "m.wav"), sound(40, "play", "a.wav")];
    expect(fresh(after, { step: 90, count: 1 }, 40)).toEqual({ todo: [], mark: { step: 40, count: 1 }, back: true });
  });

  it("knows each request the engine names, with its volume, speed and place", () => {
    expect(act(sound(1, "play", "hit.wav", { volume: 0.5, pitch: 1.5, pan: -1 }))).toEqual({
      kind: "play",
      name: "hit.wav",
      volume: 0.5,
      pitch: 1.5,
      pan: -1,
    });
    expect(act(sound(1, "music", "theme.wav"))).toEqual({ kind: "music", name: "theme.wav", volume: 1 });
    expect(act(sound(1, "stop", null, { seconds: 2 }))).toEqual({ kind: "stop", seconds: 2 });
    expect(act(sound(1, "pause"))).toEqual({ kind: "hold" });
    expect(act(sound(1, "fade", null, { volume: 0.2, seconds: 1 }))).toEqual({ kind: "fade", volume: 0.2, seconds: 1 });
    expect(act(sound(1, "effects", null, { volume: 0.6 }))).toEqual({ kind: "effects", volume: 0.6 });
    expect(act(sound(1, "something new"))).toBeNull();
  });
});

describe("the game is heard", () => {
  it("only while it plays, at the speed and volume asked", async () => {
    useStudio.setState({ step: 10, sounds: [sound(10, "play", "sounds/hit.wav")] });
    await settle();
    expect(heard.started).toEqual([]);
    useStudio.setState({ playing: true });
    useStudio.setState({
      step: 20,
      sounds: [sound(10, "play", "sounds/hit.wav"), sound(20, "play", "sounds/wall.wav", { pitch: 1.03, volume: 0.6 })],
    });
    await settle();
    expect(heard.started).toEqual([{ name: "sounds/wall.wav", rate: 1.03, volume: 0.6 }]);
    // The file is asked of the game once.
    useStudio.setState({ step: 30, sounds: [...useStudio.getState().sounds, sound(30, "play", "sounds/wall.wav")] });
    await settle();
    expect(heard.asked).toEqual(["sounds/wall.wav"]);
    expect(heard.started).toHaveLength(2);
  });

  it("not at all with Sound off, and the music a paused game started plays once it plays", async () => {
    setHearing(false);
    expect(useHearing.getState().on).toBe(false);
    useStudio.setState({ step: 0, sounds: [sound(0, "music", "sounds/theme.wav")] });
    await settle();
    expect(heard.tracks).toEqual([
      expect.objectContaining({ url: "data:audio/wav;base64,sounds/theme.wav", loop: true, playing: false }),
    ]);
    useStudio.setState({ playing: true });
    await settle();
    expect(heard.tracks[0]!.playing).toBe(true);
    useStudio.setState({ step: 5, sounds: [...useStudio.getState().sounds, sound(5, "play", "sounds/hit.wav")] });
    await settle();
    expect(heard.started).toEqual([]);
    // Paused, the music holds; the game going back stops it.
    useStudio.setState({ playing: false });
    await settle();
    expect(heard.tracks[0]!.playing).toBe(false);
    useStudio.setState({ step: 0, sounds: [sound(0, "music", "sounds/theme.wav")] });
    useStudio.setState({ playing: true });
    await settle();
    expect(heard.tracks[0]!.playing).toBe(false);
  });
});
