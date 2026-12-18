/**
 * The stubbed engine's Accept, as r185 answers it (`ide_engine::test_game`): one run is written
 * (its checksum and its three shots), and the game is tested again whole: the others told of
 * are as they were, and a run that still fails is the one told of next. The folder's watcher
 * says the files written while the test is still running, as it does in the real app.
 */
import type { Page } from "@playwright/test";
import type { StudioGame } from "./studioFixtureFiles";
import type { EngineTest } from "../src/bindings";

export async function stubAccept(page: Page) {
  await page.evaluate(async () => {
    const root = (window as unknown as { __studioGame: StudioGame }).__studioGame.root;
    const h = window.__ipc.handlers;
    const test = h.engine_test!;
    h.engine_test = (args) => {
      const accept = args.accept as string | null;
      if (accept) {
        const studio = window.__studio;
        const line = "120 steps to run checksum 5a5a5a5a5a5a5a5a: written (it was 1b1b1b1b1b1b1b1b)";
        const { runs } = studio.test;
        const each = (studio.test.each ?? []).map((one) =>
          one.run === accept ? { run: one.run, passed: true, line, steps: one.steps } : one,
        );
        const failing = each.filter((one) => !one.passed);
        const next = failing[0];
        const told: Partial<EngineTest> = next
          ? {
              passed: false,
              failed: failing.length,
              run: next.run,
              own: next.run === "demo.toml",
              line: next.line.replace(/^at step \d+: /, ""),
              said: next.line,
              step: next.step ?? null,
              steps: next.steps,
              each,
            }
          : {
              passed: true,
              failed: 0,
              run: "demo.toml",
              own: true,
              line,
              said: line,
              step: null,
              ...(each.length ? { each } : null),
            };
        studio.test = { ...told, runs, problem: next ? ((next.problem as never) ?? null) : null } as typeof studio.test;
        const shots = ["title", "mid", "end"].map((name) => `${root}/shots/${name}.png`);
        window.__ipc.emit({ type: "fsChanged", created: [], modified: [`${root}/${accept}`, ...shots], removed: [] });
      }
      return test(args);
    };
  });
}
