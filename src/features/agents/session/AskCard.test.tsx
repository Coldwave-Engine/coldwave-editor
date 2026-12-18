import { describe, expect, it } from "vitest";
import type { AgentPermissionOption } from "@/bindings";
import { render, screen } from "@testing-library/react";
import type { AgentTask } from "@/bindings";
import { useAgents } from "../store";
import {
  AskCard,
  askStepWords,
  fitsAskCard,
  permissionButtons,
  ranName,
  watchAskTimes,
  type AskEntry,
} from "./AskCard";

const option = (id: string, name: string, kind: string): AgentPermissionOption => ({ id, name, kind });
const permission = (more: Partial<AskEntry> = {}) =>
  ({
    type: "permission",
    id: 1,
    title: "bot.py",
    command: "bot.py",
    options: [],
    questions: [],
    form: null,
    chosen: null,
    ...more,
  }) as AskEntry;
const question = (multiSelect: boolean, count = 1) =>
  permission({
    command: null,
    questions: Array.from({ length: count }, (_, i) => ({
      answerKey: null,
      header: "",
      question: `Q${i}`,
      multiSelect,
      options: [{ label: "A", description: null }],
    })),
  } as unknown as Partial<AskEntry>);

describe("an ask as the studio's card", () => {
  it("orders the agent's offers as the frame: Not now, a broader allow in its words, the narrowest filled last", () => {
    const claude = permissionButtons([
      option("y", "Allow once", "allow_once"),
      option("a", "Always allow", "allow_always"),
      option("n", "Reject", "reject_once"),
    ]);
    expect(claude.map((b) => [b.label, b.quiet, b.ours])).toEqual([
      ["Not now", true, true],
      // An allowance that outlasts the conversation keeps the agent's own words.
      ["Always allow", true, false],
      ["Allow once", false, true],
    ]);
    // An agent that offers this conversation's scope: that is the narrowest, "Allow here".
    const scoped = permissionButtons([
      option("y", "Allow once", "allow_once"),
      option("s", "Allow for this session", "allow_always"),
      option("n", "Reject", "reject_once"),
    ]);
    expect(scoped.map((b) => [b.label, b.quiet])).toEqual([
      ["Not now", true],
      ["Allow once", true],
      ["Allow here", false],
    ]);
  });

  it("draws a permission and a one-answer question; a pick of several, several questions or a form keep the full form", () => {
    expect(fitsAskCard(permission())).toBe(true);
    expect(fitsAskCard(question(false))).toBe(true);
    expect(fitsAskCard(question(true))).toBe(false);
    expect(fitsAskCard(question(false, 2))).toBe(false);
    expect(fitsAskCard(permission({ form: { fields: [] } } as unknown as Partial<AskEntry>))).toBe(false);
    expect(fitsAskCard(permission({ chosen: "Allow once" }))).toBe(false);
  });

  it("says how long an ask has waited only when this window saw it arrive", () => {
    const task = { id: "t1", provider: "claude", status: "needsInput" } as AgentTask;
    const old = permission({ id: 1 } as Partial<AskEntry>);
    useAgents.setState({ entries: new Map([["t1", [old]]]) });
    const stop = watchAskTimes();
    const fresh = permission({ id: 2 } as Partial<AskEntry>);
    useAgents.setState({ entries: new Map([["t1", [old, fresh]]]) });
    const { unmount } = render(<AskCard task={task} entry={old} />);
    // Already there when the window first had the conversation: no time is guessed.
    expect(screen.queryByText(/^waiting/)).toBeNull();
    unmount();
    render(<AskCard task={task} entry={fresh} />);
    expect(screen.getByText("waiting 0:00")).toBeTruthy();
    stop();
    useAgents.setState({ entries: new Map() });
  });

  it("says an answered ask as a step: what was asked, and what the person said", () => {
    const options = [
      option("y", "Allow once", "allow_once"),
      option("s", "Allow for this session", "allow_always"),
      option("n", "Reject", "reject_once"),
    ];
    const run = (chosen: string) => askStepWords(permission({ options, chosen } as Partial<AskEntry>) as never).text;
    expect(run("Reject")).toBe("Asked to run bot.py. You said: Not now");
    expect(run("Allow once")).toBe("Allowed once: bot.py");
    expect(run("Allow for this session")).toBe("Allowed here: bot.py");
    expect(run("Cancelled")).toBe("Asked to run bot.py. Not answered.");
    const asked = (header: string, chosen: string) =>
      askStepWords({
        ...(question(false) as object),
        chosen,
        questions: [
          { answerKey: null, header, question: "Should it feel that heavy?", multiSelect: false, options: [] },
        ],
      } as never).text;
    expect(asked("Weight", "Heavy, as it is")).toBe("Asked about Weight. You said: Heavy, as it is");
    expect(asked("", "Lighter, 0.3")).toBe("Asked: Should it feel that heavy? You said: Lighter, 0.3");
    expect(asked("", "Cancelled")).toBe("Asked: Should it feel that heavy? Not answered.");
  });

  it("names a declined command by its file, never its arguments, so what the person said is whole", () => {
    expect(ranName("python3 ./bot.py --rooms 3")).toBe("./bot.py");
    // A path that would not leave the answer whole beside its outcome: the file's name alone.
    expect(ranName("python3 ../kit/bot.py --rooms 3")).toBe("bot.py");
    expect(ranName("git status --short")).toBe("git");
    expect(ranName("frost test --write")).toBe("frost");
    // A path too long to leave the answer whole: the file's name alone.
    expect(ranName("node ../../tools/scripts/very/long/folder/names/run-everything.mjs --all")).toBe(
      "run-everything.mjs",
    );
  });
});
