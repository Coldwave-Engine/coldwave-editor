/**
 * The stubbed game's `world.series`, beside studioFixture.ts: the player's place over the
 * recorded run, step by step or in stretches. Each stretch is as r185 gives it: its least,
 * its most and its last value, each with the first step it was at (`min_step`, `max_step`,
 * `last_step`). The run is the recording, so it is read past where the game stands.
 */
import type { Page } from "@playwright/test";

export async function serveStudioSeries(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const read = h.engine_read!;
    // Where the stub's player walks, from these steps on (studioFixture.ts moves it so).
    const walk: Record<number, [number, number]> = { 1: [120, 118], 40: [200, 118], 80: [360, 162], 120: [520, 118] };
    h.engine_read = (args) => {
      if (args.method !== "world.series") return read(args);
      const asked = JSON.parse((args.params as string) || "{}") as Record<string, unknown>;
      const studio = window.__studio;
      const playerAt = (step: number): number | null => {
        if (!["player", "e3.0"].includes(String(asked.entity)) || asked.component !== "Transform") return null;
        const key = Math.max(
          ...Object.keys(walk)
            .map(Number)
            .filter((k) => k <= Math.max(1, step)),
        );
        const at = walk[key]!;
        // The game as accepted, or as its recording kept it (testbase 8804d226): from step 80 on,
        // the player stood 20 to the left.
        const shift = (asked.against === "accepted" || asked.against === "recording") && step >= 80 ? -20 : 0;
        return asked.field === "x" ? at[0] + shift : asked.field === "y" ? at[1] : null;
      };
      // What it was read against, and (from the recording) which steps were not sampled: none here.
      const told = asked.against
        ? { against: asked.against, ...(asked.against === "recording" ? { missing: [] } : {}) }
        : {};
      const from = Number(asked.from ?? 0);
      const to = Number(asked.to ?? studio.step);
      if (asked.buckets === undefined) {
        const values = Array.from({ length: to - from + 1 }, (_, i) => ({ step: from + i, value: playerAt(from + i) }));
        return JSON.stringify({ step: studio.step, from, to, played_from: 0, ...told, values, buckets: null });
      }
      const count = Math.min(Number(asked.buckets), to - from + 1);
      const buckets = Array.from({ length: count }, (_, k) => {
        const first = from + Math.floor((k * (to - from + 1)) / count);
        const last = from + Math.floor(((k + 1) * (to - from + 1)) / count) - 1;
        const all = Array.from({ length: last - first + 1 }, (_, i) => ({
          step: first + i,
          value: playerAt(first + i),
        }));
        const numbers = all.filter((v): v is { step: number; value: number } => v.value !== null);
        const least = numbers.reduce<(typeof numbers)[number] | null>(
          (m, v) => (!m || v.value < m.value ? v : m),
          null,
        );
        const most = numbers.reduce<(typeof numbers)[number] | null>((m, v) => (!m || v.value > m.value ? v : m), null);
        return {
          from: first,
          to: last,
          min: least?.value ?? null,
          min_step: least?.step ?? null,
          max: most?.value ?? null,
          max_step: most?.step ?? null,
          last: playerAt(last),
          last_step: last,
        };
      });
      return JSON.stringify({ step: studio.step, from, to, played_from: 0, ...told, values: null, buckets });
    };
  });
}
