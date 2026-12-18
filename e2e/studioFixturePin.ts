/**
 * What the pinned engine says of a game that the engines before it did not, beside
 * `stubGameFiles` and installed by it. As the editor's door answers over the pinned engine:
 *
 * - the game's info (`engine_start`, `engine_info`, `engine_switch`) says which starts the
 *   engine's `project.add` takes beside its stub (`starts`: a scene as a copy, a script empty)
 *   and the names the game gives its drawing layers (`layers`, lowest
 *   number first; an empty list for a game with no `[layers]`);
 * - every field of `engine_components` says `names`: the game's layers on the `layer` of a part
 *   that draws, and none on any other field (a Collider's `layer` is not one drawn on).
 *
 * `nameLayers` gives the stub's game a `[layers]` table. `olderEngine` makes the stub answer as
 * r414 and the engines before it do, which a person may still point the editor at: no start
 * but the stub, no layers and no names (crates/ide-engine's `fields.rs`, `nil.rs` and
 * `session/files_tests.rs` hold what the door reads of those).
 */
import type { Page } from "@playwright/test";
import type { StudioGame } from "./studioFixtureFiles";

export interface StudioLayer {
  name: string;
  number: number;
}

export async function stubPinnedAnswers(page: Page) {
  await page.evaluate(() => {
    const shared = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    const h = window.__ipc.handlers;
    const [start, info, again, parts] = [h.engine_start!, h.engine_info!, h.engine_switch!, h.engine_components!];
    const says = (info: object) =>
      shared.older
        ? { ...info, starts: { copy: false, empty: false } }
        : { ...info, starts: { copy: true, empty: true }, layers: shared.layers ?? [] };
    h.engine_start = (args) => says(start(args) as object);
    h.engine_info = (args) => says(info(args) as object);
    h.engine_switch = (args) => {
      const moved = again(args) as { info: object };
      return { ...moved, info: says(moved.info) };
    };
    // The parts whose `layer` is the one a thing is drawn on, as the pinned engine marks them.
    const DRAWN = ["Rect", "Sprite", "Text", "Tilemap", "Shape", "Emitter"];
    h.engine_components = (args) => {
      const listed = parts(args) as { name: string; fields: { name: string }[] }[];
      if (shared.older) return listed;
      return listed.map((part) => ({
        ...part,
        fields: part.fields.map((field) => ({
          ...field,
          names: field.name === "layer" && DRAWN.includes(part.name) ? (shared.layers ?? []) : [],
        })),
      }));
    };
  });
}

/**
 * Names the stub's game's layers, as its project file then writes them under `[layers]` and
 * the engine lists them, lowest number first. Call it before the game is opened.
 */
export async function nameLayers(page: Page, layers: StudioLayer[]) {
  await page.evaluate((layers) => {
    const shared = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    shared.layers = [...layers].sort((a, b) => a.number - b.number);
    const project = `${shared.root}/game.toml`;
    const table = layers.map((layer) => `${layer.name} = ${layer.number}\n`).join("");
    shared.files[project] = `${shared.files[project] ?? ""}\n[layers]\n${table}`;
  }, layers);
}

/** Makes the stub answer as an engine before the pin does (r414). Call it before the game is opened. */
export async function olderEngine(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __studioGame: StudioGame }).__studioGame.older = true;
  });
}
