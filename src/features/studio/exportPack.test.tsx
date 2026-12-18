// @vitest-environment jsdom
/** The export's list of what it wrote, for a game the engine packed into one file. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/home" }));

import { DesktopFiles } from "./ExportView";

afterEach(cleanup);

const file = (path: string, bytes: number) => ({ path, bytes, gzip: null });

it("names a packed game for what it is, and other files as before", () => {
  const files = [file("acme", 4_000_000), file("game/game.pack", 120_000), file("game/art/a.png", 2000)];
  render(
    <DesktopFiles
      group={{ said: "the folder", who: "the folder", bytes: 4_122_000, gzip: null, files }}
      built={false}
    />,
  );
  const rows = screen.getAllByRole("row").map((r) => r.textContent);
  expect(rows).toEqual([
    "acmethe player, ready-made4.00 MB",
    "game/game.packthe game, packed in one file120.0 KB",
    "game/art1 file, as it is2.0 KB",
    "the folder3 files4.12 MB",
  ]);
});
