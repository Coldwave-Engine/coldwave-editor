/**
 * A person's disk with games the editor never opened (the start screen's look for them,
 * src/features/start/scan.ts): in ~/Documents/github, one at a repository's top, one a level
 * down (harbor-world/harbor) and one deeper than the look goes; one on the Desktop; and what
 * is never a game (a `scene` table, a node_modules, a hidden folder).
 */
import { HOME } from "./homeFixture";

export interface FoundDisk {
  /** Each folder's entries by path; a name ending in `/` is a folder. */
  dirs: Record<string, string[]>;
  /** Each file's text and when it changed, by path. */
  texts: Record<string, { text: string; mtimeMs: number }>;
  /** The pictures a game's `[export] icon` names, by path: drawn as that template's first picture. */
  images: Record<string, string>;
  /** Pictures the editor kept of a game's folder, as that template's first picture. */
  kept: Record<string, string>;
}

const GH = `${HOME}/Documents/github`;
const DAY = 86_400_000;
/** The disk's clock: the tests fix theirs to it. */
export const FOUND_NOW = Date.UTC(2026, 11, 1, 12);

export const FOUND: FoundDisk = {
  dirs: {
    [HOME]: ["Documents/", "Desktop/", "Developer/", "Library/", "Music/"],
    [`${HOME}/Developer`]: ["tide-pool/", "orbit/", "moth/"],
    [`${HOME}/Developer/tide-pool`]: ["game.toml"],
    [`${HOME}/Developer/orbit`]: ["game3d.toml"],
    [`${HOME}/Developer/moth`]: ["game.toml"],
    [`${HOME}/Documents`]: ["github/", "taxes/"],
    [`${HOME}/Documents/taxes`]: ["2025.pdf"],
    [GH]: ["lantern-hall/", "harbor-world/", "web-site/", "deep/", ".cache/"],
    [`${GH}/lantern-hall`]: ["game.toml", "main.luau", "art/", "node_modules/"],
    [`${GH}/lantern-hall/node_modules`]: ["game.toml"],
    [`${GH}/harbor-world`]: ["harbor/", "README.md"],
    [`${GH}/harbor-world/harbor`]: ["harbor.toml", "level.toml"],
    [`${GH}/web-site`]: ["site.toml", "index.html"],
    [`${GH}/deep`]: ["a/"],
    [`${GH}/deep/a`]: ["b/"],
    [`${GH}/deep/a/b`]: ["c/"],
    [`${GH}/deep/a/b/c`]: ["game.toml"],
    [`${HOME}/Desktop`]: ["lantern-jam/", "notes.txt"],
    [`${HOME}/Desktop/lantern-jam`]: ["game.toml"],
  },
  texts: {
    [`${GH}/lantern-hall/game.toml`]: {
      text: 'title = "Lantern Hall"\nscene = "stage.toml"\n[export]\nicon = "art/icon.png"\n',
      mtimeMs: FOUND_NOW - 2 * 3_600_000,
    },
    [`${GH}/lantern-hall/node_modules/game.toml`]: { text: 'scene = "x.toml"\n', mtimeMs: FOUND_NOW },
    [`${GH}/harbor-world/harbor/harbor.toml`]: {
      text: 'title = "Harbor"\nscene = "level.toml"\n',
      mtimeMs: FOUND_NOW - 3 * DAY,
    },
    // A scene, not a project: its `scene` is a table.
    [`${GH}/harbor-world/harbor/level.toml`]: { text: "[scene]\nname = 'level'\n", mtimeMs: FOUND_NOW - 3 * DAY },
    [`${GH}/web-site/site.toml`]: { text: '[site]\ntitle = "Home"\n', mtimeMs: FOUND_NOW },
    [`${GH}/deep/a/b/c/game.toml`]: { text: 'scene = "x.toml"\n', mtimeMs: FOUND_NOW },
    [`${HOME}/Desktop/lantern-jam/game.toml`]: { text: 'scene = "yard.toml"\n', mtimeMs: FOUND_NOW - 40 * DAY },
    [`${HOME}/Developer/tide-pool/game.toml`]: {
      text: 'title = "Tide Pool"\nscene = "pool.toml"\n',
      mtimeMs: FOUND_NOW - 1 * DAY,
    },
    [`${HOME}/Developer/orbit/game3d.toml`]: {
      text: 'title = "Orbit"\nspace = "3d"\nscene = "sky.toml"\n',
      mtimeMs: FOUND_NOW - 9 * DAY,
    },
    [`${HOME}/Developer/moth/game.toml`]: { text: 'scene = "lamp.toml"\n', mtimeMs: FOUND_NOW - 16 * DAY },
  },
  images: { [`${GH}/lantern-hall/art/icon.png`]: "ballast" },
  kept: { [`${HOME}/Desktop/lantern-jam`]: "shooter", [`${HOME}/Developer/tide-pool`]: "breaker" },
};
