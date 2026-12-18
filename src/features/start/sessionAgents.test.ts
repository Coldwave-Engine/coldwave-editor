import { beforeEach, describe, expect, it } from "vitest";
import type { AgentEntry } from "@/bindings";
import { gameNotes, keepGameNotes } from "@/platform/gameNotes";
import { onGame, trialDetail, waitingAsk } from "./SessionAgents";

describe("a game's agents on the landing", () => {
  beforeEach(() => localStorage.clear());

  it("knows a conversation on the game: begun in its folder, or working in its copy inside it", () => {
    const game = "/Users/me/Games/ballast";
    expect(onGame({ projectRoot: game, cwd: game }, game)).toBe(true);
    expect(onGame({ projectRoot: null, cwd: `${game}/.frost/copies/c1` }, game)).toBe(true);
    expect(onGame({ projectRoot: "/Users/me/Games/ballast-two", cwd: "/x" }, game)).toBe(false);
    expect(onGame({ projectRoot: "C:\\Games\\ballast", cwd: "C:\\Games\\ballast" }, "C:\\Games\\ballast\\")).toBe(true);
  });

  it("says what the newest ask not yet answered asks, a question's own words first", () => {
    const ask = (id: number, title: string, chosen: string | null, question?: string): AgentEntry =>
      ({
        type: "permission",
        id,
        title,
        options: [],
        chosen,
        ...(question ? { questions: [{ question, options: [] }] } : {}),
      }) as unknown as AgentEntry;
    expect(waitingAsk([ask(1, "Edit ball.luau", "Allow"), ask(2, "Edit slime.luau", null)])).toBe("Edit slime.luau");
    expect(waitingAsk([ask(1, "Questions", null, "Which level first?")])).toBe("Which level first?");
    expect(waitingAsk([ask(1, "Edit ball.luau", "Allow")])).toBeNull();
    expect(waitingAsk(undefined)).toBeNull();
  });

  it("says the change on trial as the game's window kept it: whose, its files, the first one's lines", () => {
    keepGameNotes("/g", {
      trialBy: "Claude",
      trial: [
        { path: "ball.luau", added: 2, removed: 1 },
        { path: "room1.toml", added: null, removed: null },
      ],
      holds: [],
      records: [],
      at: 1,
    });
    expect(trialDetail(gameNotes("/g"))).toBe("Claude · ball.luau +2 −1 · room1.toml");
    keepGameNotes("/h", {
      trialBy: null,
      trial: [{ path: "art/sheet.png", added: null, removed: null }],
      holds: [],
      records: [],
      at: 1,
    });
    expect(trialDetail(gameNotes("/h"))).toBe("art/sheet.png");
    expect(trialDetail(gameNotes("/none"))).toBeNull();
  });

  it("keeps the notes of twelve games, the one written longest ago going first", () => {
    for (let i = 0; i < 14; i++) keepGameNotes(`/g${i}`, { trialBy: null, trial: [], holds: [], records: [], at: i });
    expect(gameNotes("/g0")).toBeNull();
    expect(gameNotes("/g1")).toBeNull();
    expect(gameNotes("/g2")?.at).toBe(2);
    expect(gameNotes("/g13")?.at).toBe(13);
  });
});
