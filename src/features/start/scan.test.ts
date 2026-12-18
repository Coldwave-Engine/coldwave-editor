import { beforeEach, describe, expect, it } from "vitest";
import { _resetFoundForTests, lookForGames, placesUnder, projectNames, useFound, walk, type ScanIo } from "./scan";

/**
 * A disk: each folder's entries by path (a name ending in `/` is a folder), and the project
 * files the engine door would find in a game's folder.
 */
function disk(tree: Record<string, string[]>, texts: Record<string, string> = {}, clock = { now: 0, step: 0 }) {
  const asked: string[] = [];
  const listed: string[] = [];
  const projectText = (path: string) => texts[path] ?? (path.endsWith("/game.toml") ? 'scene = "main.toml"\n' : "");
  const io: ScanIo = {
    async list(path) {
      listed.push(path);
      clock.now += clock.step;
      const names = tree[path];
      if (!names) throw new Error(`${path} does not exist`);
      return names.map((name) =>
        name.endsWith("/")
          ? { name: name.slice(0, -1), path: `${path}/${name.slice(0, -1)}`, kind: "dir" }
          : { name, path: `${path}/${name}`, kind: "file", mtimeMs: 1000 + name.length },
      );
    },
    async project(path) {
      asked.push(path);
      clock.now += clock.step;
      // The engine's rule: a TOML file at the top whose `scene` is a string.
      const files = (tree[path] ?? [])
        .filter((n) => n.endsWith(".toml") && /^\s*scene\s*=\s*"/m.test(projectText(`${path}/${n}`)))
        .map((file) => ({ file, space: "2d", scenes: 1 }));
      const below = files.length
        ? []
        : (tree[path] ?? [])
            .filter((n) => n.endsWith("/"))
            .map((n) => ({ name: n.slice(0, -1), path: `${path}/${n.slice(0, -1)}` }))
            .filter((b) => (tree[b.path] ?? []).some((n) => /^\s*scene\s*=\s*"/m.test(projectText(`${b.path}/${n}`))));
      return { files, open: files[0]?.file ?? null, below };
    },
    async read(path) {
      return projectText(path);
    },
    now: () => clock.now,
  };
  return { io, asked, listed };
}

const HOME = "/Users/me";

describe("looking for your games", () => {
  beforeEach(() => {
    localStorage.clear();
    _resetFoundForTests();
  });

  it("looks at nothing inside the engine's or the editor's own checkout: its fixtures are its tests", async () => {
    const { io, listed } = disk({
      [`${HOME}/Documents/github`]: ["engine/", "harbor/"],
      [`${HOME}/Documents/github/engine`]: ["Cargo.toml", "crates/", "fixtures/"],
      [`${HOME}/Documents/github/engine/crates`]: [],
      [`${HOME}/Documents/github/engine/fixtures`]: ["tiers/"],
      [`${HOME}/Documents/github/engine/fixtures/tiers`]: ["game.toml"],
      [`${HOME}/Documents/github/harbor`]: ["game.toml"],
    });
    const { games } = await walk([`${HOME}/Documents/github`], io);
    expect(games.map((g) => g.path)).toEqual([`${HOME}/Documents/github/harbor`]);
    expect(listed).not.toContain(`${HOME}/Documents/github/engine/fixtures`);
  });

  it("finds the games under the places, three levels down, by the engine's rule, newest first", async () => {
    const { io } = disk(
      {
        [`${HOME}/Documents/github`]: ["harbor/", "notes/", "site/"],
        [`${HOME}/Documents/github/harbor`]: ["game.toml", "main.luau"],
        [`${HOME}/Documents/github/notes`]: ["a.md"],
        [`${HOME}/Documents/github/site`]: ["games/", "Cargo.toml"],
        [`${HOME}/Documents/github/site/games`]: ["lantern/", "tide/"],
        [`${HOME}/Documents/github/site/games/lantern`]: ["lantern.toml"],
        [`${HOME}/Documents/github/site/games/tide`]: ["tide.toml"],
      },
      {
        // A TOML file whose `scene` is a table is a bare scene, never a project.
        [`${HOME}/Documents/github/site/games/tide/tide.toml`]: "[scene]\nname = 'tide'\n",
        [`${HOME}/Documents/github/site/games/lantern/lantern.toml`]:
          'title = "The Last Lantern"\nscene = "yard.toml"\n[web]\ntitle = "Lantern page"\n[export]\nicon = "art/icon.png"\n',
        [`${HOME}/Documents/github/site/Cargo.toml`]: '[package]\nname = "site"\n',
      },
    );
    const { games, cut } = await walk([`${HOME}/Documents/github`], io);
    expect(cut).toBe(false);
    expect(games.map((g) => [g.path, g.name, g.file])).toEqual([
      [`${HOME}/Documents/github/site/games/lantern`, "The Last Lantern", "lantern.toml"],
      [`${HOME}/Documents/github/harbor`, "harbor", "game.toml"],
    ]);
    expect(games[0]!.changedAtMs).toBe(1000 + "lantern.toml".length);
    expect(games[0]!.icon).toBe(`${HOME}/Documents/github/site/games/lantern/lantern.toml\nart/icon.png`);
  });

  it("never looks inside a game, a hidden folder, a tool's or a download's, and never deeper than three", async () => {
    const root = `${HOME}/Projects`;
    const { io, asked, listed } = disk({
      [root]: ["a/", ".git/", "node_modules/", "target/", "Library/", "game/"],
      [`${root}/game`]: ["game.toml", "levels/"],
      [`${root}/game/levels`]: ["inner/"],
      [`${root}/a`]: ["b/"],
      [`${root}/a/b`]: ["c/"],
      [`${root}/a/b/c`]: ["d/", "game.toml"],
      [`${root}/a/b/c/d`]: ["game.toml"],
      [`${root}/node_modules`]: ["x/"],
    });
    const { games } = await walk([root], io);
    expect(games.map((g) => g.path)).toEqual([`${root}/a/b/c`, `${root}/game`].sort());
    const touched = [...asked, ...listed];
    for (const never of [".git", "node_modules", "target", "Library", "game/levels", "a/b/c/d"])
      expect(touched.some((p) => p.includes(`${root}/${never}`))).toBe(false);
    // The deepest level is answered by the one over it: never listed.
    expect(listed).not.toContain(`${root}/a/b`);
  });

  it("stops at its time and says so; a place inside another is walked as a place", async () => {
    const tree: Record<string, string[]> = { [`${HOME}/Documents`]: ["github/"], [`${HOME}/Documents/github`]: [] };
    for (let i = 0; i < 50; i++) {
      tree[`${HOME}/Documents/github`]!.push(`repo${i}/`);
      tree[`${HOME}/Documents/github/repo${i}`] = ["src/"];
    }
    const clock = { now: 0, step: 200 };
    const { io } = disk(tree, {}, clock);
    const { cut } = await walk([`${HOME}/Documents/github`, `${HOME}/Documents`], io, {
      depth: 3,
      folders: 4000,
      ms: 1000,
      parallel: 2,
    });
    expect(cut).toBe(true);
    expect(clock.now).toBeLessThan(4000);
    // A folder limit stops it too.
    const few = await walk([`${HOME}/Documents`], disk(tree).io, { depth: 3, folders: 5, ms: 10_000, parallel: 4 });
    expect(few.cut).toBe(true);
  });

  it("looks in the places that are there, the games folder first", async () => {
    const { io } = disk({
      [HOME]: ["Documents/", "desktop/", "Music/"],
      [`${HOME}/Documents`]: ["GitHub/", "x.txt"],
    });
    expect(await placesUnder(HOME, io, [`${HOME}/Games`])).toEqual([
      `${HOME}/Games`,
      `${HOME}/Documents/GitHub`,
      `${HOME}/desktop`,
      `${HOME}/Documents`,
    ]);
  });

  it("reads a project's own title and icon, never a table's", () => {
    expect(projectNames('scene = "a.toml"\n[web]\ntitle = "Page"\n')).toEqual({ title: null, icon: null });
    expect(projectNames('title = "Lantern Hall"\nscene = "a.toml"\n[export]\nicon = "art/icon.png"\n')).toEqual({
      title: "Lantern Hall",
      icon: "art/icon.png",
    });
  });

  it("keeps what it found on this computer, and walks once a run until asked again", async () => {
    const { io, asked } = disk({
      [HOME]: ["Games/"],
      [`${HOME}/Games`]: ["boat/"],
      [`${HOME}/Games/boat`]: ["game.toml"],
    });
    await lookForGames(HOME, `${HOME}/Games`, false, io);
    expect(useFound.getState().games.map((g) => g.name)).toEqual(["boat"]);
    expect(useFound.getState().looking).toBe(false);
    expect(JSON.parse(localStorage.getItem("coldwave.start.found")!).games[0].path).toBe(`${HOME}/Games/boat`);
    const before = asked.length;
    await lookForGames(HOME, `${HOME}/Games`, false, io);
    expect(asked.length).toBe(before);
    await lookForGames(HOME, `${HOME}/Games`, true, io);
    expect(asked.length).toBeGreaterThan(before);
  });
});
