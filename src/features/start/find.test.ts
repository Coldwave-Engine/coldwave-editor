import { describe, expect, it } from "vitest";
import { ACTIONS_AT_MOST, findAll, matched, rank, runOf, type FindAction, type Sources } from "./find";

const action = (id: string, title: string, keywords: string[] = []): FindAction => ({
  kind: "action",
  id,
  title,
  end: "",
  keywords,
});

const from: Sources = {
  games: [
    { kind: "game", path: "/u/Games/cinder", name: "cinder", end: "~/Games/cinder" },
    { kind: "game", path: "/u/Games/rocket", name: "rocket", end: "~/Games/rocket" },
  ],
  templates: [
    { kind: "template", id: "platformer", name: "Cinder", end: "A platformer: a tilemap level, a camera, lives" },
    { kind: "template", id: "ballast", name: "Ballast", end: "A physics puzzle: a crate, a lift, a seesaw" },
    { kind: "template", id: "blank", name: "Empty game", end: "One square that moves; every key written out" },
  ],
  actions: [
    action("settings.open", "Settings…"),
    action("file.openProject", "Open a folder…"),
    action("start.newGame", "New game…", ["template", "create"]),
    action("theme.next", "Next theme"),
  ],
};

const heads = (query: string) => findAll(query, from).map((s) => [s.head, s.found.length]);

describe("the start screen's find", () => {
  it("lists your games, the finished games and a start's few actions before anything is typed", () => {
    expect(heads("")).toEqual([
      ["Your games", 2],
      ["Finished games", 3],
      ["Actions", 2],
    ]);
    // The first actions in their order, not the registry's.
    expect(findAll("", from)[2]!.found.map((f) => (f.kind === "action" ? f.id : ""))).toEqual([
      "start.newGame",
      "file.openProject",
    ]);
  });

  it("answers a query from every kind, a name that starts with it first", () => {
    expect(heads("cin")).toEqual([
      ["Your games", 1],
      ["Finished games", 1],
    ]);
    const found = findAll("game", from).flatMap((s) => s.found.map((f) => (f.kind === "action" ? f.title : f.name)));
    expect(found).toEqual(["Empty game", "New game…"]);
  });

  it("finds a finished game by its line, and an action by its keywords", () => {
    expect(findAll("seesaw", from).flatMap((s) => s.found.map((f) => f.kind))).toEqual(["template"]);
    expect(rank(from.actions[2]!, "create")).toBe(3);
    expect(rank(from.actions[0]!, "zzz")).toBeNull();
  });

  it("keeps the editor's many actions to a few", () => {
    const many = { ...from, actions: Array.from({ length: 30 }, (_, i) => action(`a${i}`, `Show ${i}`)) };
    expect(findAll("show", many).find((s) => s.head === "Actions")!.found).toHaveLength(ACTIONS_AT_MOST);
  });

  it("finds nothing for a word nothing holds", () => {
    expect(findAll("qqq", from)).toEqual([]);
  });

  it("marks where the query matches, whatever its case", () => {
    expect(matched("Empty game", "GAM")).toEqual(["Empty ", "gam", "e"]);
    expect(matched("Ballast", "")).toBeNull();
    expect(matched("Ballast", "seesaw")).toBeNull();
  });

  it("runs what the landing's own controls run", () => {
    expect(runOf(from.games[0]!)).toEqual({
      id: "start.openRecent",
      arg: { path: "/u/Games/cinder", name: "cinder", left: true },
    });
    expect(runOf(from.templates[1]!)).toEqual({ id: "start.front", arg: { template: "ballast" } });
    expect(runOf(from.actions[1]!)).toEqual({ id: "file.openProject" });
  });
});
