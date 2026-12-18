import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { AgentConversationReview, AgentConversationReviewRequest } from "@/workbench/agentConversations";
import { ConversationReview } from "./ConversationReview";
import { flushConversationReview } from "./conversationReviewDrafts";

const initial: AgentConversationReview = {
  id: "ticket-draft",
  revision: 1,
  title: "Ticket draft",
  status: "Not created",
  fields: [
    { id: "title", label: "Title", kind: "text", value: "Original title" },
    { id: "description", label: "Description", kind: "multiline", value: "Original description" },
  ],
  actions: [{ id: "create", label: "Create ticket", primary: true }],
};
function updated(request: AgentConversationReviewRequest): AgentConversationReview {
  return {
    ...initial,
    revision: request.revision + 1,
    fields: initial.fields.map((field) => ({ ...field, value: request.values[field.id] ?? field.value })),
  };
}
function Fixture({
  transport,
  conversationId,
  initialReview = initial,
  busyDuringSave = false,
}: {
  transport: (request: AgentConversationReviewRequest) => Promise<AgentConversationReview | undefined>;
  conversationId?: string;
  initialReview?: AgentConversationReview;
  busyDuringSave?: boolean;
}) {
  const [review, setReview] = useState(initialReview);
  const [busy, setBusy] = useState(false);
  return (
    <ConversationReview
      conversationId={conversationId}
      review={review}
      disabled={busyDuringSave && busy}
      onReview={async (request) => {
        setBusy(true);
        try {
          const result = await transport(request);
          if (result) setReview(result);
          return result;
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}
afterEach(() => {
  vi.useRealTimers();
});
it("autosaves edited values without authorizing a service action", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async (request) => updated(request));
  render(<Fixture transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Reviewed title" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(transport).toHaveBeenCalledExactlyOnceWith({
    cardId: "ticket-draft",
    revision: 1,
    action: null,
    values: { title: "Reviewed title", description: "Original description" },
  });
  expect(screen.getByLabelText("Title")).toHaveValue("Reviewed title");
});
it("creates only on a deliberate click and includes the edits currently visible", async () => {
  const transport = vi.fn(async (request) => updated(request));
  render(<Fixture transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Reviewed title" } });
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Enter" });
  expect(transport).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create ticket" }));
  });
  expect(transport).toHaveBeenCalledExactlyOnceWith({
    cardId: "ticket-draft",
    revision: 1,
    action: "create",
    values: { title: "Reviewed title", description: "Original description" },
  });
});
it("preserves typing during a pending save and serializes the next revision", async () => {
  vi.useFakeTimers();
  let finish!: (value: AgentConversationReview) => void;
  const transport = vi
    .fn<(request: AgentConversationReviewRequest) => Promise<AgentConversationReview>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockImplementation(async (request) => updated(request));
  render(<Fixture transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "First edit" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Second edit" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(transport).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish(updated(transport.mock.calls[0]![0]));
  });
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[1]![0]).toMatchObject({ revision: 2, action: null, values: { title: "Second edit" } });
  expect(screen.getByLabelText("Title")).toHaveValue("Second edit");
});
it("drains an edit made during an earlier save before send can continue", async () => {
  vi.useFakeTimers();
  const finishes: ((review: AgentConversationReview) => void)[] = [];
  const transport = vi.fn(
    (_request: AgentConversationReviewRequest) =>
      new Promise<AgentConversationReview>((resolve) => finishes.push(resolve)),
  );
  render(<Fixture conversationId="drain-latest" transport={transport} busyDuringSave />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "First edit" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  let finished = false;
  const flush = flushConversationReview("drain-latest").then(() => {
    finished = true;
  });
  expect(screen.getByLabelText("Title")).not.toHaveAttribute("readonly");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Latest edit" } });
  await act(async () => {
    finishes[0]!(updated(transport.mock.calls[0]![0]));
  });
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[1]![0]).toMatchObject({ revision: 2, action: null, values: { title: "Latest edit" } });
  expect(finished).toBe(false);
  await act(async () => {
    finishes[1]!(updated(transport.mock.calls[1]![0]));
    await flush;
  });
  expect(finished).toBe(true);
  expect(screen.getByLabelText("Title")).toHaveValue("Latest edit");
});
it("freezes every field during a named action while preserving the submitted values", async () => {
  let finish!: (review: AgentConversationReview) => void;
  const transport = vi.fn(
    (_request: AgentConversationReviewRequest) =>
      new Promise<AgentConversationReview>((resolve) => {
        finish = resolve;
      }),
  );
  const withChoices: AgentConversationReview = {
    ...initial,
    fields: [
      ...initial.fields,
      { id: "kind", label: "Kind", kind: "select", value: "bug", options: [{ value: "bug", label: "Bug" }] },
      { id: "labels", label: "Labels", kind: "multiselect", value: ["one"], options: [{ value: "one", label: "One" }] },
    ],
  };
  render(<Fixture transport={transport} initialReview={withChoices} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Reviewed title" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create ticket" }));
  });
  expect(screen.getByLabelText("Title")).toHaveAttribute("readonly");
  expect(screen.getByLabelText("Description")).toHaveAttribute("readonly");
  expect(screen.getByLabelText("Kind")).toBeDisabled();
  expect(screen.getByLabelText("Labels")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Too late" } });
  expect(screen.getByLabelText("Title")).toHaveValue("Reviewed title");
  await act(async () => {
    finish({ ...withChoices, id: "continue", revision: 2, actions: [] });
  });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]![0]).toMatchObject({ action: "create", values: { title: "Reviewed title" } });
});
it("keeps edits after a failed save and never retries a named action automatically", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async (_request: AgentConversationReviewRequest) => {
    throw new Error("Service unavailable");
  });
  render(<Fixture transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Keep this" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create ticket" }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(transport.mock.calls.filter(([r]) => r.action === "create")).toHaveLength(1);
  expect(screen.getByLabelText("Title")).toHaveValue("Keep this");
  expect(screen.getByLabelText("Title")).not.toHaveAttribute("readonly");
  expect(screen.getByRole("alert")).toHaveTextContent("Service unavailable");
});
it("rejects send when saving the newest edit fails and keeps that edit for retry", async () => {
  vi.useFakeTimers();
  let finish!: (review: AgentConversationReview) => void;
  const transport = vi
    .fn<(request: AgentConversationReviewRequest) => Promise<AgentConversationReview>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("Latest save failed"))
    .mockImplementation(async (request) => updated(request));
  render(<Fixture conversationId="failed-drain" transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "First edit" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  const flush = flushConversationReview("failed-drain").catch((error: unknown) => error);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Latest edit" } });
  await act(async () => {
    finish(updated(transport.mock.calls[0]![0]));
    expect(await flush).toEqual(new Error("Latest save failed"));
  });
  expect(screen.getByLabelText("Title")).toHaveValue("Latest edit");
  expect(screen.getByRole("alert")).toHaveTextContent("Latest save failed");
  await act(async () => {
    await flushConversationReview("failed-drain");
  });
  expect(transport.mock.calls[2]![0]).toMatchObject({ revision: 2, action: null, values: { title: "Latest edit" } });
});
it("blocks a stale review without overwriting local edits", async () => {
  const transport = vi.fn(async (request) => updated(request));
  const view = render(<ConversationReview review={initial} onReview={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Local work" } });
  view.rerender(
    <ConversationReview
      review={{ ...initial, revision: 2, fields: [{ ...initial.fields[0]!, value: "Remote work" }] }}
      onReview={transport}
    />,
  );
  expect(screen.getByLabelText("Title")).toHaveValue("Local work");
  expect(screen.getByRole("button", { name: "Create ticket" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Use latest review" }));
  expect(screen.getByLabelText("Title")).toHaveValue("Remote work");
  expect(transport).not.toHaveBeenCalled();
});
it("does not start a queued save after the chat is closed", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async (request) => updated(request));
  const view = render(<Fixture transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Unsent edit" } });
  view.unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(transport).not.toHaveBeenCalled();
});
it("retains an unsaved draft across close and reopen without writing after close", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async (request) => updated(request));
  const view = render(<Fixture conversationId="quick-close" transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Unsent edit" } });
  view.unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(transport).not.toHaveBeenCalled();
  await expect(flushConversationReview("quick-close")).rejects.toThrow("Your edits are kept");
  render(<Fixture conversationId="quick-close" transport={transport} />);
  expect(screen.getByLabelText("Title")).toHaveValue("Unsent edit");
  await act(async () => {
    await flushConversationReview("quick-close");
  });
  expect(transport).toHaveBeenCalledExactlyOnceWith({
    cardId: "ticket-draft",
    revision: 1,
    action: null,
    values: { title: "Unsent edit", description: "Original description" },
  });
});
it("does not dispatch a blur save if the card closes before the request starts", async () => {
  const transport = vi.fn(async (request) => updated(request));
  const view = render(<Fixture conversationId="close-before-dispatch" transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Keep after blur" } });
  fireEvent.blur(screen.getByLabelText("Title"));
  view.unmount();
  await act(async () => {
    await Promise.resolve();
  });
  expect(transport).not.toHaveBeenCalled();
  render(<Fixture conversationId="close-before-dispatch" transport={transport} />);
  expect(screen.getByLabelText("Title")).toHaveValue("Keep after blur");
  await act(async () => {
    await flushConversationReview("close-before-dispatch");
  });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]![0]).toMatchObject({ action: null, values: { title: "Keep after blur" } });
});
it("keeps failed-save values and their base revision after reopening", async () => {
  const transport = vi
    .fn<(request: AgentConversationReviewRequest) => Promise<AgentConversationReview>>()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockImplementation(async (request) => updated(request));
  const view = render(<Fixture conversationId="failed-close" transport={transport} />);
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Still mine" } });
  await act(async () => {
    await expect(flushConversationReview("failed-close")).rejects.toThrow("Offline");
  });
  view.unmount();
  render(<Fixture conversationId="failed-close" transport={transport} />);
  expect(screen.getByLabelText("Description")).toHaveValue("Still mine");
  expect(screen.getByRole("alert")).toHaveTextContent("Offline");
  await act(async () => {
    await flushConversationReview("failed-close");
  });
  expect(transport.mock.calls[1]![0]).toMatchObject({
    revision: 1,
    action: null,
    values: { description: "Still mine" },
  });
});
it("does not reuse retained fields for another chat or card and detects a newer base on reopen", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async (request) => updated(request));
  const view = render(<ConversationReview conversationId="scoped-draft" review={initial} onReview={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Local only" } });
  view.rerender(<ConversationReview conversationId="other-chat" review={initial} onReview={transport} />);
  expect(screen.getByLabelText("Title")).toHaveValue("Original title");
  view.rerender(
    <ConversationReview conversationId="scoped-draft" review={{ ...initial, id: "other-card" }} onReview={transport} />,
  );
  expect(screen.getByLabelText("Title")).toHaveValue("Original title");
  view.rerender(
    <ConversationReview conversationId="scoped-draft" review={{ ...initial, revision: 2 }} onReview={transport} />,
  );
  expect(screen.getByLabelText("Title")).toHaveValue("Local only");
  expect(screen.getByRole("alert")).toHaveTextContent("This review changed");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    await expect(flushConversationReview("scoped-draft")).rejects.toThrow("This review changed");
  });
  expect(transport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use latest review" }));
  expect(screen.getByLabelText("Title")).toHaveValue("Original title");
  view.unmount();
  await expect(flushConversationReview("scoped-draft")).resolves.toBeUndefined();
});
it("reconciles an in-flight acknowledgement after remount before saving newer edits", async () => {
  vi.useFakeTimers();
  let finish!: (review: AgentConversationReview) => void;
  const transport = vi
    .fn<(request: AgentConversationReviewRequest) => Promise<AgentConversationReview>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockImplementation(async (request) => updated(request));
  const view = render(<Fixture conversationId="in-flight-reopen" transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "First edit" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Later edit" } });
  view.unmount();
  render(<Fixture conversationId="in-flight-reopen" transport={transport} />);
  expect(screen.getByLabelText("Title")).toHaveValue("Later edit");
  await act(async () => {
    finish(updated(transport.mock.calls[0]![0]));
  });
  expect(transport).toHaveBeenCalledTimes(1);
  await act(async () => {
    await flushConversationReview("in-flight-reopen");
  });
  expect(transport.mock.calls[1]![0]).toMatchObject({ revision: 2, action: null, values: { title: "Later edit" } });
  expect(screen.getByLabelText("Title")).toHaveValue("Later edit");
});

it("shows action progress during a long-running named action instead of claiming to save", async () => {
  vi.useFakeTimers();
  let finish!: (review: AgentConversationReview | undefined) => void;
  const transport = vi.fn(
    (_request: AgentConversationReviewRequest) =>
      new Promise<AgentConversationReview | undefined>((resolve) => {
        finish = resolve;
      }),
  );
  const review = { ...initial, actions: [{ id: "connect", label: "Connect service" }] };
  render(<Fixture transport={transport} initialReview={review} />);
  fireEvent.click(screen.getByRole("button", { name: "Connect service" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(screen.getByRole("status")).toHaveTextContent("Working…");
  expect(screen.queryByText("Saving…")).toBeNull();
  expect(screen.getByRole("button", { name: "Connect service" })).toBeDisabled();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]![0].action).toBe("connect");
  await act(async () => {
    finish(undefined);
  });
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("labels only a pending autosave as Saving and clears it after persistence", async () => {
  vi.useFakeTimers();
  let finish!: (review: AgentConversationReview) => void;
  const transport = vi.fn(
    (_request: AgentConversationReviewRequest) =>
      new Promise<AgentConversationReview>((resolve) => {
        finish = resolve;
      }),
  );
  render(<Fixture transport={transport} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Saved edit" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  expect(screen.getByRole("status")).toHaveTextContent("Saving…");
  expect(transport.mock.calls[0]![0].action).toBeNull();
  await act(async () => {
    finish(updated(transport.mock.calls[0]![0]));
  });
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("offers retry only for the failed action and repeats it with the preserved draft", async () => {
  let finish!: (review: AgentConversationReview) => void;
  const transport = vi
    .fn<(request: AgentConversationReviewRequest) => Promise<AgentConversationReview>>()
    .mockRejectedValueOnce(new Error("Sign-in expired"))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const review = { ...initial, actions: [{ id: "connect", label: "Connect service" }, ...initial.actions] };
  render(<Fixture transport={transport} initialReview={review} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Keep this exact draft" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Connect service" }));
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Sign-in expired");
  expect(screen.getByLabelText("Title")).toHaveValue("Keep this exact draft");
  expect(screen.getByRole("button", { name: "Create ticket" })).toBeEnabled();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Try again: Connect service" }));
  });
  expect(screen.queryByRole("button", { name: /^Try again:/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Connect service" })).toBeDisabled();
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[1]![0]).toEqual(transport.mock.calls[0]![0]);
  expect(transport.mock.calls[1]![0]).toMatchObject({ action: "connect", values: { title: "Keep this exact draft" } });
  await act(async () => {
    finish({ ...updated(transport.mock.calls[1]![0]), actions: review.actions });
  });
  expect(screen.getByRole("button", { name: "Connect service" })).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByLabelText("Title")).toHaveValue("Keep this exact draft");
});

it("offers the same retry when a named action returns a failed review snapshot", async () => {
  const transport = vi.fn(async () => ({ ...initial, revision: 2, error: "Service unavailable" }));
  render(<Fixture transport={transport} />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create ticket" }));
  });
  expect(screen.getByRole("button", { name: "Try again: Create ticket" })).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Service unavailable");
});

it("does not turn unrelated actions into retries after an autosave failure", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async (_request: AgentConversationReviewRequest) => {
    throw new Error("Save failed");
  });
  const review = { ...initial, actions: [{ id: "connect", label: "Connect service" }, ...initial.actions] };
  render(<Fixture transport={transport} initialReview={review} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Keep the unsaved edit" } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Save failed");
  expect(screen.queryByRole("button", { name: /^Try again:/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Connect service" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Create ticket" })).toBeEnabled();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]![0].action).toBeNull();
  expect(screen.getByLabelText("Title")).toHaveValue("Keep the unsaved edit");
});
