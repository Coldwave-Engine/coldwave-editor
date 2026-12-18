import { beforeEach, describe, expect, it } from "vitest";
import type { Action } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { useKeymap } from "@/platform/keymap";
import { FIND_SWITCHES } from "./findSwitches";
import { keysCount, keysCountInFind, keysOfPlace, type Listed } from "./placeKeys";

const action = (id: string, over: Partial<Action> & { sentence?: string | false } = {}) =>
  ({ id, title: id, run: () => {}, ...over }) as Listed;

const ACTIONS = [
  action("studio.game.playPause", { sentence: "Play or pause the game", when: "studio.running" }),
  action("studio.game.stepBack", { sentence: "Step back", when: "studio.running" }),
  action("studio.export", { sentence: "Export the game", when: "studio.exportable" }),
  action("studio.layout.focus", { sentence: false }),
  // The picture's four switches, as actions.ts declares them: settings, with no sentence.
  ...FIND_SWITCHES.map((s) => action(s.action, { title: s.title, sentence: false, when: "studio.running" })),
  action("editor.format", { sentence: "Format the file" }),
];
const GAME = { "studio.running": true };
const number = (words: string) => Number(words.match(/\d+/)?.[0]);

beforeEach(() => useKeymap.setState({ overrides: {} }));

describe("the keys of a place: one name, one count", () => {
  it("Find's row and the list's head read the same number, for the same place", () => {
    useKeymap.setState({
      overrides: {
        "studio.game.playPause": ["Space", "K"],
        "studio.game.stepBack": ["Comma"],
        "studio.export": ["Mod+E"],
        "editor.format": ["Mod+L"],
      },
    });
    const place = keysOfPlace(ACTIONS, GAME);
    // The keys the rows draw, one cap each: not every key of the keymap, and not another place's.
    expect(place.keys).toBe(place.rows.flatMap((r) => r.keys).length);
    expect(place.keys).toBe(3);
    expect(number(keysCount(tx, place))).toBe(3);
    expect(number(keysCountInFind(tx, place))).toBe(3);
    expect(keysCountInFind(tx, place)).toBe("3 keys, 2 of them yours");
    // Another place, another count, and again one count for both.
    const wider = keysOfPlace(ACTIONS, { ...GAME, "studio.exportable": true });
    expect(number(keysCountInFind(tx, wider))).toBe(number(keysCount(tx, wider)));
    expect(wider.keys).toBe(4);
  });

  it("says the head's words when none of the keys is the person's own", () => {
    const place = keysOfPlace(ACTIONS, GAME);
    expect(keysCountInFind(tx, place)).toBe(keysCount(tx, place));
  });

  it("lists a switch of the picture that has a key under its setting's name, sorted in and counted", () => {
    const before = keysOfPlace(ACTIONS, GAME);
    expect(before.rows.some((r) => r.id.startsWith("studio.view."))).toBe(false);
    useKeymap.setState({
      overrides: Object.fromEntries(FIND_SWITCHES.map((s, i) => [s.action, [`Alt+Shift+${i + 1}`]])),
    });
    const place = keysOfPlace(ACTIONS, GAME);
    const switches = place.rows.filter((r) => r.id.startsWith("studio.view."));
    expect(switches.map((r) => r.sentence).sort()).toEqual(
      ["Bodies and zones", "Grid", "Snap to the tiles", "The camera's frame"].sort(),
    );
    expect(place.keys).toBe(before.keys + 4);
    const keyed = place.rows.filter((r) => r.keys.length).map((r) => r.sentence);
    expect(keyed).toEqual([...keyed].sort((a, b) => a.localeCompare(b)));
    // Not offered in the place, not a row: a switch follows its action's `when` as every row does.
    expect(keysOfPlace(ACTIONS, {}).rows.some((r) => r.id.startsWith("studio.view."))).toBe(false);
  });

  it("names every one of the eye's switches as actions.ts titles it", async () => {
    const { studioActions } = await import("./actions");
    const real = studioActions(() => Promise.resolve());
    for (const s of FIND_SWITCHES) expect(real.find((a) => a.id === s.action)?.title).toBe(s.title);
  }, 30_000);
});
