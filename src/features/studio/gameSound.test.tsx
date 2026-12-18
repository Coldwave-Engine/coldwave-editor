import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { tablesOf, useGame } from "./gameSaid";
import { SoundTable } from "./GameSound";

const sent = vi.hoisted(() => vi.fn());
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: sent,
}));
beforeEach(() => {
  sent.mockClear();
  useGame.setState({ open: { sound: true } });
});
afterEach(cleanup);

describe("the project's sound distances", () => {
  it("reads written values and their table line, without inventing engine defaults", () => {
    const tables = tablesOf('scene = "room.toml"\n[sound]\nnear = 1.25 # full\nfar = 12\n[net]\nnear = 99');
    expect(tables.sound).toEqual({ near: "1.25", far: "12" });
    expect(tables.lines.sound).toBe(2);
    expect(tablesOf("[sound]\nfar = 8").sound).toEqual({ near: null, far: "8" });
    expect(tablesOf("[window]\nsize = [960, 540]").sound).toBeNull();
  });

  it("uses the game card's existing read-only rows and source link to edit the table in Code", () => {
    const tables = tablesOf('scene = "room.toml"\n[sound]\nnear = 1.25\nfar = 12');
    render(<SoundTable sound={tables.sound!} at={tables.lines.sound} />);
    expect(screen.getByText("1.25 m")).toBeInTheDocument();
    expect(screen.getByText("12 m")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "game.toml:2" }));
    expect(sent).toHaveBeenCalledWith("studio.why.open", { file: "game.toml", line: 2 });
  });

  it("says that an omitted value is engine-owned rather than filling in a number", () => {
    render(<SoundTable sound={{ near: null, far: "8" }} at={1} />);
    expect(screen.getByText("as the engine sets it")).toBeInTheDocument();
    expect(screen.queryByText("2 m")).toBeNull();
  });
});
