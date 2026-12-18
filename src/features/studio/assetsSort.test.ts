import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { registerAction } from "@/platform/actions";
import { resolveMenuItems } from "@/ui/Menu";
import { SORT_ACTION, SORTS, sortName, sortRows } from "./assetsSort";

let off: () => void;
const ran: unknown[] = [];

beforeEach(() => {
  ran.length = 0;
  off = registerAction({ id: SORT_ACTION, title: "Order the game's files", run: ({ arg }) => void ran.push(arg) });
});
afterEach(() => off());

describe("the Assets' order menu", () => {
  it("draws one row per order, each under a key of its own", () => {
    const rows = resolveMenuItems(sortRows("name", (name) => name));
    expect(rows.map((r) => r.label)).toEqual(["Last changed", "Name", "Kind", "Size"]);
    // The menu draws its rows as a list keyed by these: two alike and one row is drawn for both.
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(rows.map((r) => r.checked)).toEqual([false, true, false, false]);
  });

  it("runs the one action with the row's order", () => {
    for (const row of resolveMenuItems(sortRows("changed", (name) => name))) row.run?.();
    expect(ran).toEqual(SORTS.map(([by]) => by));
    expect(sortName("size")).toBe("Size");
  });
});
