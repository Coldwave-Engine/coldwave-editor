/** Earlier moments: the host's seek details and the pinned engine's lack of step capture. */
import type { Page } from "@playwright/test";
import type { EngineFrame, EngineWound } from "../src/bindings";

export async function stubMoments(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    h.engine_capture_at = () => null;
    const seek = h.engine_seek!;
    h.engine_seek = (args) => {
      const frame = seek(args) as EngineFrame;
      const studio = window.__studio;
      const played = studio.played ?? studio.step;
      // As the door goes back: from the moment it kept at each ten seconds passed, else the start.
      const kept = Array.from({ length: Math.floor(played / 600) }, (_, i) => (i + 1) * 600);
      const from = kept.filter((k) => k <= studio.step).at(-1) ?? 0;
      const wound: EngineWound = {
        from,
        start: from ? "keyframe" : "start",
        steps: studio.step - from,
        ms: 3.2,
        keyframes: kept,
        keptTo: played,
        changed: studio.changedBack ?? false,
        // The edits by hand made after the moment and not in it: none in the stubbed game's run.
        editsAfter: 0,
        edits: [],
      };
      return {
        ...frame,
        wound,
        keptTo: played > studio.step ? played : null,
        keyframes: kept.filter((k) => k <= studio.step || !studio.changedBack),
      };
    };
  });
}
