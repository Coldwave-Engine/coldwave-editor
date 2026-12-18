import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AgentProvider, AgentTask } from "@/bindings";
import * as ipc from "@/platform/ipc";
import { ContextMenuHost } from "@/ui";
import { setChromeFilter } from "@/workbench/chromeFilter";
import { provideEditorService, type EditorService } from "@/workbench/contributions";
import { useAgents } from "../store";
import { useCarry } from "../continueWith";
import { AgentFact, CarryStrip } from "./ContinueControl";

const task: AgentTask = {
  id: "task-1",
  title: "Faster ball",
  provider: "claude",
  model: null,
  status: "ready",
  isolation: "local",
  cwd: "/games/pong",
  projectRoot: "/games/pong",
  branch: null,
  base: null,
  baseCommit: null,
  error: null,
  createdMs: 0,
  updatedMs: 0,
  config: [],
  commands: [],
  usage: null,
  queue: [],
} as AgentTask;

const provider = (id: string, name: string, installed = true) => ({ id, name, installed }) as AgentProvider;

const status = (shown: AgentTask = task) => (
  <>
    <AgentFact task={shown} />
    <CarryStrip task={shown} />
  </>
);

let remove: (() => void) | null = null;

beforeEach(() => {
  localStorage.clear();
  useCarry.setState({ offered: {} });
  provideEditorService({ openInput: vi.fn(async () => {}) } as unknown as EditorService);
  useAgents.setState({
    providers: [provider("claude", "Claude"), provider("codex", "Codex"), provider("cursor", "Cursor", false)],
    tasks: new Map([[task.id, task]]),
    entries: new Map([[task.id, [{ type: "user", text: "Make the ball faster", attachments: [] }]]]),
  });
});

afterEach(() => {
  remove?.();
  remove = null;
  vi.restoreAllMocks();
});

describe("the agent of an open conversation", () => {
  it("is a plain fact where the layout does not carry conversations on", () => {
    render(status());
    expect(screen.queryByRole("button", { name: "Agent" })).toBeNull();
  });

  it("is a plain fact when no other agent is installed, and waits while the agent works", () => {
    remove = setChromeFilter({ conversation: { newTitle: "", prompt: "", scope: false, context: () => "" } });
    const { unmount } = render(status({ ...task, status: "running" }));
    expect(screen.getByRole("button", { name: "Agent" })).toHaveProperty("disabled", true);
    unmount();
    useAgents.setState({ providers: [provider("claude", "Claude"), provider("cursor", "Cursor", false)] });
    render(status());
    expect(screen.queryByRole("button", { name: "Agent" })).toBeNull();
  });

  it("is a control that continues with another installed agent, carrying what was asked and the game", async () => {
    remove = setChromeFilter({
      conversation: {
        newTitle: "",
        prompt: "",
        scope: false,
        context: () => "The game: /games/pong/game.toml",
        carryNote: () => "A change is on trial.",
      },
    });
    const created = { ...task, id: "task-2", provider: "codex" };
    const call = vi.spyOn(ipc, "call").mockResolvedValue(created as never);
    const create = vi.spyOn(ipc.commands, "agentCreate").mockReturnValue(undefined as never);
    const rename = vi.spyOn(ipc.commands, "agentRename").mockReturnValue(undefined as never);
    render(
      <>
        {status()}
        <ContextMenuHost />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    // One that is not installed is not a row: it is behind More agents…, the last row.
    expect(await screen.findByText("More agents…")).toBeTruthy();
    expect(screen.queryByText(/Cursor/)).toBeNull();
    const rows = screen.getAllByRole("menuitem").map((row) => row.textContent);
    expect(rows.at(-1)).toBe("More agents…");
    fireEvent.click(await screen.findByText("Continue with Codex"));
    // Nothing is sent before the person has seen what will be carried.
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText("Carries 1 request")).toBeTruthy();
    expect(screen.getByText(/1\. Make the ball faster/)).toBeTruthy();
    expect(screen.getByText("A change is on trial.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const request = create.mock.calls[0]![0];
    expect(request.provider).toBe("codex");
    expect(request.projectRoot).toBe("/games/pong");
    expect(request.prompt.text).toContain('Continued from "Faster ball" (Claude).');
    expect(request.prompt.text).toContain("1. Make the ball faster");
    expect(request.prompt.text).toContain("The game: /games/pong/game.toml");
    await waitFor(() => expect(useAgents.getState().tasks.has("task-2")).toBe(true));
    // To the person it is the same conversation: it keeps its name.
    expect(rename).toHaveBeenCalledWith("task-2", "Faster ball");
    // Remembered for the project, and the new session knows where it came from.
    expect(JSON.parse(localStorage.getItem("coldwave.conversation.agent")!)).toEqual({ "/games/pong": "codex" });
    expect(JSON.parse(localStorage.getItem("coldwave.conversation.continued")!)).toEqual({ "task-2": "task-1" });
    // The earlier conversation says where it goes on, and the composer is back in its place.
    await waitFor(() => expect(screen.queryByText("Carries 1 request")).toBeNull());
    expect(await screen.findByText("Continued with Codex")).toBeTruthy();
  });

  it("says in the column why it could not continue, and offers the way back from one that could not start", async () => {
    remove = setChromeFilter({ conversation: { newTitle: "", prompt: "", scope: false, context: () => "" } });
    vi.spyOn(ipc, "call").mockRejectedValue(new Error("Codex needs you to sign in. Run codex login."));
    vi.spyOn(ipc.commands, "agentCreate").mockReturnValue(undefined as never);
    const { unmount } = render(
      <>
        {status()}
        <ContextMenuHost />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    fireEvent.click(await screen.findByText("Continue with Codex"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect((await screen.findByRole("alert")).textContent).toContain("needs you to sign in");
    // Still there to try again or cancel.
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    unmount();
    // A conversation carried here whose agent failed to start leads back to the one before.
    const failed = { ...task, id: "task-3", provider: "codex", status: "failed" } as AgentTask;
    useAgents.setState({
      tasks: new Map([
        [task.id, task],
        [failed.id, failed],
      ]),
    });
    localStorage.setItem("coldwave.conversation.continued", JSON.stringify({ "task-3": "task-1" }));
    useCarry.setState({ offered: {} });
    render(status(failed));
    expect(screen.getByText("Back to Claude")).toBeTruthy();
  });
});
