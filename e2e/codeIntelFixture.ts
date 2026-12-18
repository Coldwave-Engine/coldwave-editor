/**
 * A game's script with the engine's knowledge of it, as engine r336 answers for the first 2D
 * game (`fixtures/studio/code-intel-r336.json`, recorded with `frost serve` and `frost reference`):
 * the API as Luau types and the whole reference, the names `script.complete` offers inside a
 * script's texts, every place `graph.uses` finds for a name, and what `game.check` says of two
 * mistakes. The game's files in the editor are the recorded game's, so lines and columns agree.
 */
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { openCode } from "./codeFixture";

interface Item {
  label: string;
  kind: string;
  detail: string;
  about: string;
}
interface Use {
  file: string;
  line: number;
  column: number;
  how: string;
}
export interface Recorded {
  types: string;
  text: string;
  complete: Record<"part" | "field" | "action", { at: [number, number]; said: { from: number; items: Item[] } }>;
  uses: Record<string, { uses: Use[] }>;
  check: Record<
    "typo" | "outside",
    { problems: { file: string; line: number; message: string; code: string; severity: string }[] }
  >;
}

export const RECORDED = JSON.parse(
  readFileSync(new URL("./fixtures/studio/code-intel-r336.json", import.meta.url), "utf8"),
) as Recorded;

const FIRST = new URL("../crates/ide-engine/tests/fixtures/first-2d/", import.meta.url);
/** The recorded game's project file: the first 2D game's, with a library and a tuning number. */
export const PROJECT = readFileSync(new URL("game.toml", FIRST), "utf8")
  .replace('scripts = ["demo.luau"]', 'scripts = ["demo.luau"]\nlibraries = ["lib/kit.luau"]')
  .concat("\n[tuning]\nspeed = 48\n");
export const SCENE = readFileSync(new URL("demo.toml", FIRST), "utf8");
export const SCRIPT = readFileSync(new URL("demo.luau", FIRST), "utf8");

/** Code open on `script`, with the engine answering as it did for the recorded game. */
export async function openIntel(page: Page, script = SCRIPT) {
  await openCode(page, script);
  await page.evaluate(
    ({ project, scene, recorded }) => {
      const h = window.__ipc.handlers;
      const texts = (window as unknown as { __codeTexts: Record<string, string> }).__codeTexts;
      const docs = (window as unknown as { __codeDocs: Map<string, string> }).__codeDocs;
      for (const [file, text] of [
        ["game.toml", project],
        ["demo.toml", scene],
      ] as const) {
        texts[file] = text;
        docs.set(`/dev/acme-api/${file}`, text);
      }
      h.engine_reference = () => ({
        types: recorded.types,
        text: recorded.text,
        game: true,
        names: {
          actions: ["move_x", "jump"],
          sounds: [],
          libraries: ["lib/kit.luau"],
          scenes: [{ file: "demo.toml", entities: ["ground", "platform", "player"] }],
        },
      });
      const read = h.engine_read!;
      h.engine_read = (args) => {
        const asked = JSON.parse(args.params as string);
        if (args.method === "graph.uses") {
          const key = `${asked.kind}:${asked.part ? `${asked.part}.` : ""}${asked.name}`;
          return JSON.stringify({ read: "text", columns: "utf16", uses: recorded.uses[key]?.uses ?? [] });
        }
        if (args.method === "script.complete") {
          // Which list the engine gave for a place like this one, cut to what is written so far.
          const line: string = (asked.source as string).split("\n")[asked.line - 1] ?? "";
          const before = line.slice(0, asked.column - 1);
          const quote = before.lastIndexOf('"');
          const kind = /input\.\w+\([^)]*"[^"]*$/.test(before)
            ? "action"
            : /\b(get|set)\([^,]*,\s*"[^"]*",\s*"[^"]*$/.test(before)
              ? "field"
              : /\b(get|set|has|each)\([^"]*"[^"]*$/.test(before)
                ? "part"
                : null;
          const typed = before.slice(quote + 1);
          const items = kind ? recorded.complete[kind].said.items.filter((i) => i.label.startsWith(typed)) : [];
          return JSON.stringify({ from: quote + 2, items, read: "text", columns: "utf16" });
        }
        return read(args);
      };
      h.apply_workspace_edit = () => null;
    },
    { project: PROJECT, scene: SCENE, recorded: RECORDED },
  );
  // What the engine answers in the text (the names in a string, the uses, the check) is asked of
  // a game that is up: on a busy machine Code is open well before the game is, and a name typed
  // then is listed from the editor's own reading alone. The conversation comes up beside the
  // text after it, and narrows it: a word's place is measured once the window has done so.
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/features/studio/store.ts";
        return (await import(/* @vite-ignore */ path)).useStudio.getState().phase;
      }),
    )
    .toBe("ready");
}

/**
 * The pointer resting on `word`, on the line that has `has`, until the editor's card for it shows.
 * The card asks a still pointer on the word; while the window is still arriving the text can move
 * under it, so the pointer is put again where the word now stands, as a person's hand would be.
 */
export async function hoverWord(page: Page, has: string, word: string) {
  const card = page.locator(".cm-tooltip-hover");
  await expect(async () => {
    const at = await page.evaluate(
      async ({ has, word }) => {
        const path = "/src/editor/api.ts";
        const view = (await import(/* @vite-ignore */ path)).activeEditor()!.view;
        const doc = view.state.doc.toString();
        const c = view.coordsAtPos(doc.indexOf(word, doc.indexOf(has)) + Math.floor(word.length / 2))!;
        return { x: c.left + 1, y: (c.top + c.bottom) / 2 };
      },
      { has, word },
    );
    await page.mouse.move(at.x, at.y);
    await expect(card).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/** What the check finds, as the stubbed engine answers `game.check`, and the files checked again. */
export async function checkFinds(page: Page, problems: Recorded["check"]["typo"]["problems"]) {
  await page.evaluate((problems) => {
    window.__studio.problems = problems.map((p) => ({
      file: p.file,
      line: p.line - 1,
      code: p.code,
      error: p.severity === "error",
      message: p.message,
    }));
    window.__ipc.emit({ type: "fsChanged", created: [], modified: ["/dev/acme-api/demo.luau"], removed: [] });
  }, problems);
}
