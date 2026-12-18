/**
 * The game's copies on the stubbed engine, answered as engine r289 answered them over its own
 * streams (`e2e/fixtures/studio/copies-r556.json`, made with the rectangle game of the engine
 * door's tests): three copies, "lip" a wider last note (its agent's hand joined and played its
 * copy), "paint" the platform painted, "wider" the last note wider still. Each of the person's
 * commands answers with the engine's next answer to that command, and the list and the line
 * move on to what the engine said after it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

interface Step {
  method: string;
  params: Record<string, unknown>;
  answer: Record<string, unknown>;
}

const here = dirname(fileURLToPath(import.meta.url));
// The separate r251 stream recording supplies copy.diff; the copy workflow is r289.
const pin = JSON.parse(readFileSync(join(here, "fixtures/studio/landing-r251.json"), "utf8")) as {
  copies: Record<string, unknown>;
  landing: unknown;
};
// The door answers a value where a test differs as text, as the engine wrote it ("16.0"): the
// recording's numbers are read as their text, never as a number that loses its writing.
const recorded = JSON.parse(
  readFileSync(join(here, "fixtures/studio/copies-r556.json"), "utf8").replace(
    /"(value|was)": (-?[0-9][0-9.eE+-]*)/g,
    '"$1": "$2"',
  ),
) as { steps: Step[] };

/** The recorded answers, the game's folder written as the stub's project root. */
export async function stubCopies(page: Page, keeps = true): Promise<void> {
  await stubRecorded(page, recorded.steps, keeps);
}

/**
 * The copies as engine r289 answered them (`copies-keep-r556.json`): parked, woken and
 * handed over; and, after `servedAgain`, as a new engine serving the same game found them.
 */
const keeping = JSON.parse(readFileSync(join(here, "fixtures/studio/copies-keep-r556.json"), "utf8")) as {
  session: Step[];
  servedAgain: Step[];
};

/**
 * When the recordings' landings were made (seconds since 1970, the first landing's `at`): a
 * page that counts today's landings stands on that day, an hour later, whenever they are
 * recorded again.
 */
export const RECORDED_AT = Math.min(
  ...[...recorded.steps, ...keeping.session, ...keeping.servedAgain].flatMap((step) =>
    step.method === "copy.landed" ? ((step.answer.entries ?? []) as { at: number }[]).map((entry) => entry.at) : [],
  ),
);

export async function stubKeptCopies(page: Page, servedAgain = false): Promise<void> {
  await stubRecorded(page, servedAgain ? keeping.servedAgain : keeping.session, true);
}

/** Answers each copy command with the engine's next recorded answer to it. `keeps`: the door's own word that the engine parks and hands over copies. */
async function stubRecorded(page: Page, recordedSteps: Step[], keeps: boolean): Promise<void> {
  await page.evaluate(
    async ({ steps, keeps, pin }) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const root: string = useProject.getState().project.root;
      const all = JSON.parse(JSON.stringify(steps).replaceAll("{root}", root)) as typeof steps;
      const h = window.__ipc.handlers;
      // Where the engine stands: the last command of the person's it answered. What it lists
      // there is what it listed right after that command, else the last it listed before.
      let at = all.findIndex((s) => s.method === "copy.list");
      const reads = new Set(["copy.list", "copy.landed"]);
      const latest = (method: string) => {
        for (let i = at + 1; i < all.length && reads.has(all[i]!.method); i++)
          if (all[i]!.method === method) return all[i]!.answer;
        return all.slice(0, at + 1).findLast((s) => s.method === method)?.answer;
      };
      const engineSaid = (answer: Record<string, unknown>) => {
        if ("code" in answer && "message" in answer) throw { kind: "invalid", message: answer.message, detail: null };
        return answer;
      };
      /** The engine's next answer to `method` for `copy` after where it stands, and it stands there. */
      const next = (method: string, copy: string | null) => {
        const found = all.findIndex(
          (s, i) => i > at && s.method === method && (copy === null || s.params.copy === copy),
        );
        if (found < 0) throw { kind: "invalid", message: `${method} ${copy} was not recorded next`, detail: null };
        at = found;
        return all[found]!.answer;
      };
      window.__copies = { asked: [] };
      h.engine_copies = () => ({ ...(latest("copy.list") ?? { landing: 0, copies: [] }), keeps });
      h.engine_copy_landed = () => latest("copy.landed") ?? { landing: 0, entries: [] };
      h.engine_copy_test = ({ copy, says, withCopies }) => {
        window.__copies.asked.push({ method: "change.test", copy, says, with: withCopies });
        const found = all.find((s) => s.method === "change.test" && s.params.copy === copy);
        return engineSaid(found!.answer);
      };
      h.engine_copy_land = ({ copy, says }) => {
        window.__copies.asked.push({ method: "copy.land", copy, says });
        return engineSaid(next("copy.land", copy as string));
      };
      h.engine_copy_rebase = ({ copy }) => {
        window.__copies.asked.push({ method: "copy.rebase", copy });
        return engineSaid(next("copy.rebase", copy as string));
      };
      h.engine_copy_drop = ({ copy }) => {
        window.__copies.asked.push({ method: "copy.drop", copy });
        return engineSaid(next("copy.drop", copy as string));
      };
      h.engine_copy_park = ({ copy }) => {
        window.__copies.asked.push({ method: "copy.park", copy });
        return engineSaid(next("copy.park", copy as string));
      };
      h.engine_copy_wake = ({ copy }) => {
        window.__copies.asked.push({ method: "copy.wake", copy });
        return next("copy.wake", copy as string);
      };
      h.engine_copy_give = ({ copy, task }) => {
        window.__copies.asked.push({ method: "copy.give", copy, task });
        return engineSaid(next("copy.give", copy as string));
      };
      // r251 answers a copy's lines and keeps the first landing's texts.
      h.engine_copy_diff = ({ copy, landing }) => {
        window.__copies.asked.push({ method: "copy.diff", copy, landing });
        if (landing === 1) return pin.landing;
        if (typeof copy === "string" && copy in pin.copies) return pin.copies[copy];
        throw { kind: "invalid", message: "E0551: the landing's texts are not kept.", detail: null };
      };
      h.engine_project_undo = ({ change }) => {
        window.__copies.asked.push({ method: "project.undo", change });
        return engineSaid(next("project.undo", null));
      };
    },
    { steps: recordedSteps, keeps, pin },
  );
}

declare global {
  interface Window {
    __copies: { asked: Record<string, unknown>[] };
  }
}
