/**
 * The engine door sends a playing game's events as bytes (src/platform/enginePlayed.ts). The
 * stubbed engines send theirs as the engine's events; here each one sent through a play's
 * channel (`engine_play`'s `onEvent`) is made the door's bytes on its way, by the page's own
 * encoder.
 */
import type { Page } from "@playwright/test";

export async function stubPlayed(page: Page) {
  await page.evaluate(async () => {
    const encoder = "/src/platform/enginePlayed.ts";
    const { playedBytes } = await import(/* @vite-ignore */ encoder);
    const plays = new Set<number>();
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => unknown } })
      .__TAURI_INTERNALS__;
    const invoke = internals.invoke;
    internals.invoke = (cmd, args, ...rest) => {
      if (cmd === "engine_play") plays.add((args as { onEvent: { id: number } }).onEvent.id);
      return invoke(cmd, args, ...rest);
    };
    const send = window.__ipc.send;
    window.__ipc.send = (channel, message) =>
      send(channel, plays.has((channel as { id: number }).id) ? playedBytes(message) : message);
  });
}
