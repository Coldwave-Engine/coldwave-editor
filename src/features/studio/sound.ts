/**
 * Hearing the game, as a preview. The engine plays no sound for the editor: it writes down
 * what the game asks to hear (`audio.requests`, the ticks on the timeline). While the game
 * plays, each new request is done here with the game's own file: a sound played, music
 * started, held, faded or stopped, the volumes set. It is heard a moment after the game asked,
 * and without the engine's limit on sounds at once; the engine's own window mixes it exactly.
 */
import { create } from "zustand";
import { call, commands, type EngineSound } from "@/platform/ipc";
import { useStudio } from "./store";

const SAVED = "coldwave.studio.sound";

function saved(): boolean {
  try {
    return localStorage.getItem(SAVED) !== "off";
  } catch {
    return true;
  }
}

/** Whether the game is heard; a person's choice, kept between runs. */
export const useHearing = create<{ on: boolean }>(() => ({ on: saved() }));

export function setHearing(on: boolean) {
  useHearing.setState({ on });
  try {
    localStorage.setItem(SAVED, on ? "on" : "off");
  } catch {
    // Not kept: it holds for this run.
  }
}

/** How far the requests have been done: up to a step, and how many of that step's. */
export interface Mark {
  step: number;
  count: number;
}

/**
 * The requests not done yet, and the mark after them. The list holds the newest requests in
 * the order the game made them; the last step's may grow when it is read again. `at` is the
 * step the game stands at: a list that went back before the mark (the game started again or
 * went back) is taken as done up to there, so nothing from before now is heard.
 */
export function fresh(
  sounds: readonly EngineSound[],
  mark: Mark,
  at: number,
): { todo: EngineSound[]; mark: Mark; back: boolean } {
  const count = (step: number) => sounds.filter((s) => s.step === step).length;
  const last = sounds.at(-1);
  if (!last) return { todo: [], mark, back: false };
  if (last.step < mark.step || (last.step === mark.step && count(last.step) < mark.count))
    return { todo: [], mark: { step: at, count: count(at) }, back: true };
  const todo = [
    ...sounds.filter((s) => s.step === mark.step).slice(mark.count),
    ...sounds.filter((s) => s.step > mark.step),
  ];
  return { todo, mark: { step: last.step, count: count(last.step) }, back: false };
}

/** What one request does to what is heard. */
export type Act =
  | { kind: "play"; name: string; volume: number; pitch: number; pan: number }
  | { kind: "music"; name: string; volume: number }
  | { kind: "stop"; seconds: number }
  | { kind: "hold" }
  | { kind: "resume" }
  | { kind: "fade"; volume: number; seconds: number }
  | { kind: "volume"; volume: number }
  | { kind: "effects"; volume: number };

/** A request as the engine names it, as something to do; null for one this preview does not know. */
export function act(sound: EngineSound): Act | null {
  const volume = sound.volume ?? 1;
  switch (sound.request) {
    case "play":
      return sound.name
        ? { kind: "play", name: sound.name, volume, pitch: sound.pitch ?? 1, pan: sound.pan ?? 0 }
        : null;
    case "music":
      return sound.name ? { kind: "music", name: sound.name, volume } : null;
    case "stop":
      return { kind: "stop", seconds: sound.seconds ?? 0 };
    case "pause":
      return { kind: "hold" };
    case "resume":
      return { kind: "resume" };
    case "fade":
      return { kind: "fade", volume, seconds: sound.seconds ?? 0 };
    case "volume":
      return { kind: "volume", volume };
    case "effects":
      return { kind: "effects", volume };
    default:
      return null;
  }
}

/** The sound out of the webview: one gain for all, one for what `play` plays, one for the music. */
class Speaker {
  private context = new AudioContext();
  private out = this.context.createGain();
  private all = this.context.createGain();
  private effects = this.context.createGain();
  private music = this.context.createGain();
  private track: { element: HTMLAudioElement; gain: GainNode; held: boolean } | null = null;
  private files = new Map<string, Promise<string | null>>();
  private buffers = new Map<string, Promise<AudioBuffer | null>>();

  constructor() {
    this.effects.connect(this.all);
    this.music.connect(this.all);
    this.all.connect(this.out);
    this.out.connect(this.context.destination);
  }

  private file(name: string): Promise<string | null> {
    let got = this.files.get(name);
    if (!got) {
      got = call(commands.engineSound(name)).catch(() => null);
      this.files.set(name, got);
    }
    return got;
  }

  private buffer(name: string): Promise<AudioBuffer | null> {
    let got = this.buffers.get(name);
    if (!got) {
      got = this.file(name).then(async (url) => {
        if (!url) return null;
        const bytes = await (await fetch(url)).arrayBuffer();
        return this.context.decodeAudioData(bytes).catch(() => null);
      });
      this.buffers.set(name, got);
    }
    return got;
  }

  private ramp(gain: GainNode, to: number, seconds: number) {
    const now = this.context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    if (seconds > 0) gain.gain.linearRampToValueAtTime(to, now + seconds);
    else gain.gain.setValueAtTime(to, now);
  }

  heard(on: boolean) {
    this.ramp(this.out, on ? 1 : 0, 0);
  }

  async do(what: Act, audible: boolean) {
    switch (what.kind) {
      case "play": {
        if (!audible) return;
        const buffer = await this.buffer(what.name);
        if (!buffer) return;
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = what.pitch;
        const gain = this.context.createGain();
        gain.gain.value = what.volume;
        const pan = this.context.createStereoPanner();
        pan.pan.value = what.pan;
        source.connect(gain).connect(pan).connect(this.effects);
        source.start();
        return;
      }
      case "music": {
        this.dropTrack();
        const url = await this.file(what.name);
        if (!url) return;
        const element = new Audio(url);
        element.loop = true;
        const gain = this.context.createGain();
        gain.gain.value = what.volume;
        this.context.createMediaElementSource(element).connect(gain).connect(this.music);
        this.track = { element, gain, held: false };
        if (this.context.state === "running") void element.play().catch(() => {});
        return;
      }
      case "stop": {
        const track = this.track;
        if (!track) return;
        if (what.seconds <= 0) return this.dropTrack();
        this.ramp(track.gain, 0, what.seconds);
        setTimeout(() => this.track === track && this.dropTrack(), what.seconds * 1000);
        return;
      }
      case "hold":
        if (this.track) {
          this.track.held = true;
          this.track.element.pause();
        }
        return;
      case "resume":
        if (this.track) {
          this.track.held = false;
          if (this.context.state === "running") void this.track.element.play().catch(() => {});
        }
        return;
      case "fade":
        return this.ramp(this.music, what.volume, what.seconds);
      case "volume":
        return this.ramp(this.all, what.volume, 0);
      case "effects":
        return this.ramp(this.effects, what.volume, 0);
    }
  }

  private dropTrack() {
    this.track?.element.pause();
    this.track = null;
  }

  /** The game plays on, or is paused: what is heard goes on or holds with it. */
  async going(on: boolean) {
    if (on) {
      await this.context.resume().catch(() => {});
      if (this.track && !this.track.held) void this.track.element.play().catch(() => {});
    } else {
      this.track?.element.pause();
      await this.context.suspend().catch(() => {});
    }
  }

  /** The game started again or went back: nothing of before is heard, and the volumes are as at a start. */
  reset() {
    this.dropTrack();
    for (const gain of [this.all, this.effects, this.music]) this.ramp(gain, 1, 0);
  }

  close() {
    this.dropTrack();
    void this.context.close().catch(() => {});
  }
}

/**
 * Follows the game: each new request is done as it is read. A sound played is heard only
 * while the game plays; music and volumes follow every request, so the music a paused game
 * started is heard once it plays. A game started again, or one that went back, starts over.
 */
export function installSound(): () => void {
  let speaker: Speaker | null = null;
  let mark: Mark = { step: useStudio.getState().step, count: 0 };
  // A webview with no Web Audio (a test's page) hears nothing.
  const hear = () => {
    if (!speaker && typeof AudioContext !== "undefined") {
      speaker = new Speaker();
      speaker.heard(useHearing.getState().on);
    }
    return speaker;
  };
  const offStudio = useStudio.subscribe((s, was) => {
    if (s.project !== was.project || s.phase !== "ready") {
      mark = { step: 0, count: 0 };
      speaker?.reset();
      void speaker?.going(false);
      return;
    }
    if (s.playing !== was.playing) void (s.playing ? hear()?.going(true) : speaker?.going(false));
    if (s.sounds === was.sounds) return;
    const went = fresh(s.sounds, mark, s.step);
    mark = went.mark;
    if (went.back) speaker?.reset();
    const on = useHearing.getState().on;
    for (const sound of went.todo) {
      const what = act(sound);
      if (what && (what.kind !== "play" || s.playing)) void hear()?.do(what, on);
    }
  });
  const offHearing = useHearing.subscribe((h) => speaker?.heard(h.on));
  return () => {
    offStudio();
    offHearing();
    speaker?.close();
    speaker = null;
  };
}
