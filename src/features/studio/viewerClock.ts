/**
 * The viewer's clocks, pure: where a playing sound or animation stands at a moment of the wall
 * clock, played, held, moved and sped up or slowed for the preview; what frame of a clip shows
 * then; and what a sound file says of itself in its head (channels, rate, bits) and its wave as
 * peaks, computed once and drawn at any width. Nothing here touches the page or the engine.
 */

/**
 * A clock of media time. `at` is the wall time (ms) it was last set at while playing, null while
 * held; `base` the media time (s) then; `rate` how many media seconds pass in a wall second.
 */
export interface Clock {
  base: number;
  at: number | null;
  rate: number;
}

export const heldAt = (seconds = 0, rate = 1): Clock => ({ base: seconds, at: null, rate });

/** The media time at wall time `wall` (ms). */
export const timeOf = (c: Clock, wall: number): number =>
  c.at === null ? c.base : c.base + ((wall - c.at) / 1000) * c.rate;

export const play = (c: Clock, wall: number): Clock => (c.at === null ? { ...c, at: wall } : c);

export const hold = (c: Clock, wall: number): Clock => ({ ...c, base: timeOf(c, wall), at: null });

/** The clock put at `seconds`, playing on from there if it was playing. */
export const seek = (c: Clock, seconds: number, wall: number): Clock => ({
  ...c,
  base: seconds,
  at: c.at === null ? null : wall,
});

/** Another rate from now on: the time stands where it is. */
export const withRate = (c: Clock, rate: number, wall: number): Clock => ({
  base: timeOf(c, wall),
  at: c.at === null ? null : wall,
  rate,
});

/** Where a sound of `length` seconds is at media time `t`: looping, round again; else stopped at its end. */
export function soundAt(t: number, length: number, loop: boolean): { at: number; over: boolean } {
  if (length <= 0) return { at: 0, over: true };
  if (loop) return { at: ((t % length) + length) % length, over: false };
  if (t >= length) return { at: length, over: true };
  return { at: Math.max(0, t), over: false };
}

/** A clip as the viewer plays it: its frames, how many a second, whether it loops (`clips.ts`'s `frameAt` steps it). */
export interface Played {
  count: number;
  fps: number;
  loop: boolean;
}

/** How long a clip lasts once through, in seconds. */
export const clipLength = (p: Played) => (p.fps > 0 ? p.count / p.fps : 0);

/** The media time a frame starts at: where a step to that frame puts the clock. */
export const frameStart = (p: Played, frame: number) => (p.fps > 0 ? frame / p.fps + 1e-6 : 0);

/** The preview's rates, in the order the rate button goes through them. */
export const RATES = [1, 2, 0.5, 0.25] as const;

export const nextRate = (rate: number) => RATES[(RATES.indexOf(rate as (typeof RATES)[number]) + 1) % RATES.length]!;

/** A rate as the transport says it: 1×, ½×, ¼×, 2×. */
export const rateWords = (rate: number) => `${rate === 0.5 ? "½" : rate === 0.25 ? "¼" : String(rate)}×`;

/** Seconds as the editor's time: `0:01.3`, `1:02.0` (tenths, cut, never rounded up). */
export function clockOf(seconds: number): string {
  const tenths = Math.floor(Math.max(0, seconds) * 10 + 1e-6);
  const minutes = Math.floor(tenths / 600);
  const whole = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(whole).padStart(2, "0")}.${tenths % 10}`;
}

/** What a sound file says of itself: channels, samples a second, bits a sample (null where it does not say). */
export interface SoundFacts {
  format: "wav" | "ogg" | null;
  channels: number | null;
  rate: number | null;
  bits: number | null;
}

/** Reads a WAV's `fmt ` chunk or an Ogg Vorbis identification header; nulls for anything else. */
export function soundFacts(bytes: Uint8Array): SoundFacts {
  const none: SoundFacts = { format: null, channels: null, rate: null, bits: null };
  const text = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 12 && text(0, 4) === "RIFF" && text(8, 4) === "WAVE") {
    let at = 12;
    while (at + 8 <= bytes.length) {
      const size = view.getUint32(at + 4, true);
      if (text(at, 4) === "fmt " && at + 24 <= bytes.length)
        return {
          format: "wav",
          channels: view.getUint16(at + 10, true),
          rate: view.getUint32(at + 12, true),
          bits: view.getUint16(at + 22, true),
        };
      at += 8 + size + (size % 2);
    }
    return { ...none, format: "wav" };
  }
  if (bytes.length >= 4 && text(0, 4) === "OggS") {
    // The first page carries the identification header: 0x01 "vorbis", version, channels, rate.
    for (let at = 0; at + 16 <= bytes.length && at < 512; at++)
      if (bytes[at] === 1 && text(at + 1, 6) === "vorbis")
        return { format: "ogg", channels: bytes[at + 11]!, rate: view.getUint32(at + 12, true), bits: null };
    return { ...none, format: "ogg" };
  }
  return none;
}

/**
 * A sound's wave as `n` columns, each the lowest and highest sample under it over every
 * channel (from -1 to 1): computed once, then drawn at whatever width by `peaksAt`.
 */
export function wavePeaks(channels: readonly Float32Array[], n: number): { low: Float32Array; high: Float32Array } {
  const low = new Float32Array(n);
  const high = new Float32Array(n);
  const length = channels[0]?.length ?? 0;
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * length) / n));
    let lo = 0;
    let hi = 0;
    for (const data of channels)
      // Up to the first sample of the next column too: the wave is whole however few samples a column has.
      for (let s = from; s <= to && s < length; s++) {
        const v = data[s]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    low[i] = lo;
    high[i] = hi;
  }
  return { low, high };
}

/** The peaks gathered into `width` columns, for a canvas that many device pixels wide. */
export function peaksAt(peaks: { low: Float32Array; high: Float32Array }, width: number): [number, number][] {
  const n = peaks.low.length;
  const out: [number, number][] = [];
  for (let x = 0; x < width; x++) {
    const from = Math.floor((x * n) / width);
    const to = Math.max(from + 1, Math.floor(((x + 1) * n) / width));
    let lo = 0;
    let hi = 0;
    for (let i = from; i <= to && i < n; i++) {
      lo = Math.min(lo, peaks.low[i]!);
      hi = Math.max(hi, peaks.high[i]!);
    }
    out.push([lo, hi]);
  }
  return out;
}
