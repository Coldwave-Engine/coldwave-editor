import type { AgentEntry } from "@/bindings";
import { describe, expect, it } from "vitest";
import { carriedFrom, carriedPrompt } from "./continueWith";

const user = (text: string, sentMs: number | null = null): AgentEntry => ({
  type: "user",
  text,
  attachments: [],
  sentMs,
});
const agent = (text: string): AgentEntry => ({ type: "agent", text });

describe("carrying a conversation on with another agent", () => {
  it("says where it came from, every request with what came of it, the last answer and the layout's context", () => {
    const carried = carriedPrompt(
      { title: "Faster ball" },
      "Claude",
      [
        user("Make the ball faster", 100),
        agent("Done: 420 to 520."),
        user("And the paddles", 200),
        agent("Paddles at 400."),
      ],
      "The game: pong\nOn trial: pong.luau",
      (sentMs, untilMs) =>
        sentMs === 100 && untilMs === 200 ? { text: "0:02.5 kept", files: ["pong.luau"] } : undefined,
    );
    const { text } = carried;
    expect(text.split("\n")[0]).toBe('Continued from "Faster ball" (Claude).');
    expect(text).toContain("1. Make the ball faster\n   Outcome: 0:02.5 kept (pong.luau)\n2. And the paddles\n");
    expect(text).toContain("The last answer:\nPaddles at 400.");
    expect(text).not.toContain("Done: 420");
    expect(text).toContain("On trial: pong.luau");
    expect(carried).toMatchObject({ requests: 2, answer: true });
    expect(carriedFrom(text)).toBe('"Faster ball" (Claude)');
  });

  it("carries requests whole, clamps a long answer, and does not carry its own carrying", () => {
    const first = carriedPrompt({ title: "A" }, "Claude", [user("one")], undefined).text;
    const long = `request ${"x".repeat(900)} end`;
    const carried = carriedPrompt(
      { title: "B" },
      "Codex",
      [user(first), user(long), agent("y".repeat(9000))],
      undefined,
    );
    expect(carried.text).not.toContain('Continued from "A"');
    expect(carried.text).toContain(`1. ${long}`);
    expect(carried.requests).toBe(1);
    expect(carried.text.length).toBeLessThan(long.length + 4000 + 300);
    expect(carried.text).toContain("…");
  });

  it("says when there is nothing to carry but the context", () => {
    expect(carriedPrompt({ title: "C" }, "Claude", [], "The game: pong")).toMatchObject({ requests: 0, answer: false });
  });

  it("knows a message that is not one", () => {
    expect(carriedFrom("Make it faster")).toBeNull();
  });
});
