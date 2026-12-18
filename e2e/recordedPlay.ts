/**
 * A playing game's pictures sent to the window at sixty a second from a fixed recording (two
 * pictures of Embers, 3D at 960 by 540, as the engine r336 makes them fast,
 * `fixtures/studio/embers-frames-r336.json`), and what holds such a run: the pictures shown to
 * nine in ten of those sent, and the window's time a picture to a few times a bare decode of the
 * same picture measured just before on the same page.
 */
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

interface Recorded {
  frames: { step: number; width: number; height: number; png: string; took: Record<string, number> }[];
}
const recorded = JSON.parse(
  readFileSync(new URL("./fixtures/studio/embers-frames-r336.json", import.meta.url), "utf8"),
) as Recorded;

export interface Run {
  sent: number;
  drawn: number;
  /** The window's time for a picture (bytes, decode, paint), its median, and a bare decode's. */
  window: number;
  reference: number;
  stages: Record<string, { median: number } | undefined>;
}

/** Sends the recording at sixty a second for `seconds`, each picture parsed from text as the channel delivers it. */
export async function playRecording(page: Page, seconds: number): Promise<Run> {
  return page.evaluate(
    async ({ frames, seconds }) => {
      const studio = window.__studio;
      const [framesPath, selfPath] = ["/src/features/studio/frames.ts", "/src/features/studio/selfProfile.ts"];
      const feed = (await import(/* @vite-ignore */ framesPath)) as typeof import("../src/features/studio/frames");
      const self = (await import(/* @vite-ignore */ selfPath)) as typeof import("../src/features/studio/selfProfile");
      // The reference: the same picture decoded bare, five times, on this page and this machine now.
      const bare: number[] = [];
      for (let i = 0; i < 5; i++) {
        const began = performance.now();
        const bytes = Uint8Array.from(atob(frames[i % 2]!.png), (c) => c.charCodeAt(0));
        (await createImageBitmap(new Blob([bytes], { type: "image/png" }))).close();
        bare.push(performance.now() - began);
      }
      bare.sort((a, b) => a - b);
      const reference = bare[2]!;
      // Each picture as the door sends it, kept as text: the channel's delivery parses it.
      const texts = frames.map((f) =>
        JSON.stringify({
          kind: "frame",
          step: 0,
          width: f.width,
          height: f.height,
          png: f.png,
          ms: 16,
          sentAt: 0,
          view: null,
          viewProjection: null,
          wound: null,
          keptTo: null,
          keyframes: null,
          took: { step: 0.4, capture: 15.5, ...f.took },
        }),
      );
      self.resetSelfProfile();
      const before = feed.feedStats().drawn;
      const from = studio.step;
      let sent = 0;
      const t0 = performance.now();
      await new Promise<void>((done) => {
        const timer = window.setInterval(() => {
          const elapsed = performance.now() - t0;
          if (elapsed > seconds * 1000) {
            window.clearInterval(timer);
            done();
            return;
          }
          const message = JSON.parse(texts[sent % 2]!) as { step: number; sentAt: number };
          message.step = from + 1 + sent;
          message.sentAt = Date.now();
          studio.step = message.step;
          window.__ipc.send(studio.channel, message);
          sent++;
        }, 1000 / 60);
      });
      // The last picture sent is given its time to be shown.
      await new Promise((r) => setTimeout(r, 200));
      const profile = self.selfProfile();
      const median = (stage: string) => profile.stages[stage as keyof typeof profile.stages]?.median ?? 0;
      return {
        sent,
        drawn: feed.feedStats().drawn - before,
        window: median("bytes") + median("decode") + median("paint"),
        reference,
        stages: profile.stages,
      };
    },
    { frames: recorded.frames, seconds },
  );
}

/** Why a run does not hold, or null when it does. */
export function fault(run: Run): string | null {
  if (run.drawn < run.sent * 0.9) return `${run.drawn} of ${run.sent} pictures shown`;
  // Decoding is the window's whole cost: the rest (bytes, paint) is a few milliseconds more.
  const allowed = run.reference * 3 + 6;
  if (run.window > allowed)
    return `the window's ${run.window.toFixed(1)} ms a picture is over ${allowed.toFixed(1)} (a bare decode ${run.reference.toFixed(1)} ms)`;
  return null;
}
