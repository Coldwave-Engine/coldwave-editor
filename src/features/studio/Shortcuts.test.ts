import { beforeEach, describe, expect, it } from "vitest";
import type { Action } from "@/platform/actions";
import { useKeymap } from "@/platform/keymap";
import { keysOfPlace, type Listed } from "./placeKeys";

const shortcutRows = (actions: Listed[], context: Record<string, boolean>) => keysOfPlace(actions, context).rows;

const action = (id: string, over: Partial<Action> & { sentence?: string | false } = {}) =>
  ({ id, title: id, run: () => {}, ...over }) as Action & { sentence?: string | false };

beforeEach(() => useKeymap.setState({ overrides: {} }));

describe("the keys of the place in front", () => {
  const actions = [
    action("studio.game.playPause", { sentence: "Play or pause the game", when: "studio.running" }),
    action("studio.layout.focus", { sentence: false }),
    action("studio.export", { sentence: "Export the game", when: "studio.running && studio.exportable" }),
    action("studio.game.seek", { sentence: "Go to a moment", hidden: true }),
    action("editor.format", { sentence: "Format the file" }),
  ];

  it("lists only what is offered there and has a sentence, by its sentence, never its id", () => {
    const rows = shortcutRows(actions, { "studio.running": true });
    expect(rows.map((r) => r.sentence)).toEqual(["Play or pause the game"]);
    expect(rows.every((r) => !r.sentence.includes("studio."))).toBe(true);
    expect(shortcutRows(actions, { "studio.running": true, "studio.exportable": true }).map((r) => r.id)).toEqual(
      expect.arrayContaining(["studio.game.playPause", "studio.export"]),
    );
  });

  it("shows a key the person rebound, not the keymap's own", () => {
    useKeymap.setState({ overrides: { "studio.game.playPause": ["Shift+P"] } });
    const [row] = shortcutRows(actions, { "studio.running": true });
    expect(row?.keys).toEqual(["Shift+P"]);
  });
});
