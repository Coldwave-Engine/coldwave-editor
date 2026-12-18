/**
 * A playing game's messages as the engine door sends them (`engine_play`): bytes, not text.
 * Each is a short header, the event as JSON with a picture's `png` left empty, and then the
 * picture: four bytes (little-endian) saying the header's length, the header, then the
 * picture's pixels when the engine shared them (`pixelsOf`), else its PNG file as it is. The door reads the engine's base64 once and the window never does, so a
 * picture of a megabyte is not made text, sent as text and read back.
 */
import type { EngineEvent } from "./ipc";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * A playing game's picture that came as its pixels (RGBA rows from the top: the engine's shared
 * picture, read by the door), as they are, with nothing to decode; null for a PNG file.
 */
export function pixelsOf(frame: { width: number; height: number }, data: Uint8Array<ArrayBuffer>): ImageData | null {
  if (data.byteLength !== frame.width * frame.height * 4 || PNG.every((b, i) => data[i] === b)) return null;
  return new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), frame.width, frame.height);
}

export interface Played {
  event: EngineEvent;
  /** The picture's PNG file; null when the message carries none (a picture the same as the last, a stop). */
  picture: Uint8Array<ArrayBuffer> | null;
}

/**
 * Reads one message. It comes as an `ArrayBuffer` in the desktop app; through a remote host's
 * server the same bytes come as a list of numbers.
 */
export function readPlayed(message: ArrayBuffer | ArrayLike<number>): Played {
  const all = message instanceof ArrayBuffer ? new Uint8Array(message) : Uint8Array.from(message);
  const length = new DataView(all.buffer, all.byteOffset, all.byteLength).getUint32(0, true);
  const event = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + length))) as EngineEvent;
  const picture = all.subarray(4 + length);
  return { event, picture: picture.byteLength ? picture : null };
}

/**
 * The message the door sends for the engine's `event`, its picture's base64 made bytes: the
 * unit tests' engine, and the browser tests' (e2e/playedFixture.ts), which make it in the page
 * itself: a byte at a time in a plain loop. Made with a callback a byte, that work was the
 * window's, and a run at sixty a second showed 71 to 113 of its 187 pictures.
 */
export function playedBytes(event: EngineEvent): ArrayBuffer {
  const text = atob(event.kind === "frame" ? event.png : "");
  const picture = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) picture[i] = text.charCodeAt(i);
  const header = new TextEncoder().encode(JSON.stringify(event.kind === "frame" ? { ...event, png: "" } : event));
  const out = new Uint8Array(4 + header.byteLength + picture.byteLength);
  new DataView(out.buffer).setUint32(0, header.byteLength, true);
  out.set(header, 4);
  out.set(picture, 4 + header.byteLength);
  return out.buffer;
}
