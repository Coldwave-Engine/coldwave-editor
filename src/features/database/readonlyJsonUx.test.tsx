import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JsonValueEditor, JsonValueWindow } from "./JsonValueEditor";
import { DataView } from "./DataView";
import * as json from "./jsonValue";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 24,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 24, key: index })),
    scrollToIndex: () => {},
    cancelScroll: () => {},
  }),
}));
class PreviewWorker {
  static all: PreviewWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    PreviewWorker.all.push(this);
  }
  reply(data: unknown) {
    act(() => this.onmessage?.({ data } as MessageEvent));
  }
}
const raw = ' \n{"n":900719925474099312345,"n":-0,"v":1.2300e+30,"text":"' + "x".repeat(260_000) + '"}\t';
const viewOf = () => EditorView.findFromDOM(document.querySelector('.cm-content[aria-label="JSON value"]')!)!;
const show = (text = raw, onChange = vi.fn()) => ({
  ...render(<JsonValueEditor initial={text} validate readOnly ariaLabel="JSON value" onChange={onChange} />),
  onChange,
});
beforeEach(() => {
  PreviewWorker.all = [];
  vi.stubGlobal("Worker", PreviewWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("read-only JSON display", () => {
  it("formats large JSON in a worker, then restores exact raw text without reporting transformed changes", () => {
    const { onChange } = show();
    const worker = PreviewWorker.all.at(-1)!;
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "preview", text: raw });
    expect(screen.getByRole("status")).toHaveTextContent("Preparing pretty view…");
    expect(viewOf().state.doc.toString()).toBe(raw);
    const pretty = json.formatJson(raw);
    worker.reply({ status: "ready", text: pretty });
    expect(viewOf().state.doc.toString()).toBe(pretty);
    expect(viewOf().state.readOnly).toBe(true);
    expect(screen.getByRole("button", { name: "Pretty" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(viewOf().state.doc.toString()).toBe(raw);
    fireEvent.click(screen.getByRole("button", { name: "Pretty" }));
    expect(viewOf().state.doc.toString()).toBe(pretty);
    expect(PreviewWorker.all).toHaveLength(1);
    expect(onChange.mock.calls.every(([text, , pending]) => text === raw && !pending)).toBe(true);
  });
  it("cancels on Raw, ignores stale replies and permits a new formatting request", () => {
    show();
    const old = PreviewWorker.all.at(-1)!;
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(old.terminate).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Pretty" }));
    const newer = PreviewWorker.all.at(-1)!;
    expect(newer).not.toBe(old);
    old.reply({ status: "ready", text: "stale" });
    expect(viewOf().state.doc.toString()).toBe(raw);
    newer.reply({ status: "ready", text: json.formatJson(raw) });
    expect(viewOf().state.doc.toString()).toContain('\n  "n": 900719925474099312345');
  });
  it("keeps mixed raw line endings exactly through Pretty and Raw display", () => {
    const text = ' \r\n{\r"n":900719925474099312345,\n"n":-0\r\n}\t';
    const { onChange } = show(text);
    expect(viewOf().state.doc.toString()).toBe(text);
    PreviewWorker.all.at(-1)!.reply({ status: "ready", text: json.formatJson(text) });
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(viewOf().state.doc.toString()).toBe(text);
    expect(onChange).toHaveBeenLastCalledWith(text, null, false);
  });
  it("does not parse a large readonly value on the UI thread", () => {
    const parse = vi.spyOn(JSON, "parse");
    show();
    expect(parse.mock.calls.some(([text]) => text === raw)).toBe(false);
    expect(PreviewWorker.all.at(-1)!.postMessage).toHaveBeenCalledWith({ type: "preview", text: raw });
  });
  it.each(["construct", "postMessage"] as const)("retains raw and supports retry after worker %s failure", (stage) => {
    if (stage === "construct") {
      vi.stubGlobal(
        "Worker",
        class {
          constructor() {
            throw new Error("private worker error");
          }
        },
      );
    } else {
      vi.stubGlobal(
        "Worker",
        class extends PreviewWorker {
          postMessage = vi.fn(() => {
            throw new Error("private worker error");
          });
        },
      );
    }
    show();
    expect(viewOf().state.doc.toString()).toBe(raw);
    expect(screen.getByRole("status")).toHaveTextContent("Could not prepare pretty view. Raw text is unchanged.");
    if (stage === "postMessage") expect(PreviewWorker.all.at(-1)!.terminate).toHaveBeenCalled();
    vi.stubGlobal("Worker", PreviewWorker);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(PreviewWorker.all.at(-1)!.postMessage).toHaveBeenCalledWith({ type: "preview", text: raw });
  });
  it("keeps an empty NULL value available without reporting invalid JSON", () => {
    render(<JsonValueEditor initial="" emptyIsNull validate readOnly ariaLabel="JSON value" onChange={vi.fn()} />);
    expect(PreviewWorker.all).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Pretty" })).toBeDisabled();
    expect(screen.getByRole("status")).not.toHaveTextContent("Invalid JSON");
  });
  it("terminates on replacement and unmount, leaving the new value untouched by old replies", () => {
    const { rerender, unmount, onChange } = show();
    const old = PreviewWorker.all.at(-1)!;
    const replacement = '{"next":2}';
    rerender(<JsonValueEditor initial={replacement} validate readOnly ariaLabel="JSON value" onChange={onChange} />);
    expect(old.terminate).toHaveBeenCalled();
    old.reply({ status: "ready", text: "stale" });
    expect(viewOf().state.doc.toString()).toBe(replacement);
    const current = PreviewWorker.all.at(-1)!;
    const calls = onChange.mock.calls.length;
    unmount();
    expect(current.terminate).toHaveBeenCalled();
    current.reply({ status: "ready", text: "after unmount" });
    expect(onChange).toHaveBeenCalledTimes(calls);
  });
  it.each(["error", "messageerror"] as const)(
    "keeps raw on worker %s and offers a retry without exposing worker errors",
    (kind) => {
      show();
      const worker = PreviewWorker.all.at(-1)!;
      act(() => {
        if (kind === "error")
          worker.onerror?.({ preventDefault: vi.fn(), message: "sensitive data" } as unknown as ErrorEvent);
        else worker.onmessageerror?.();
      });
      expect(viewOf().state.doc.toString()).toBe(raw);
      expect(screen.getByRole("status")).toHaveTextContent("Could not prepare pretty view. Raw text is unchanged.");
      expect(screen.getByRole("status")).not.toHaveTextContent("sensitive data");
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(PreviewWorker.all).toHaveLength(2);
    },
  );
  it("ends a stuck formatting worker after two seconds and offers retry", () => {
    vi.useFakeTimers();
    show();
    const worker = PreviewWorker.all.at(-1)!;
    act(() => vi.advanceTimersByTime(2000));
    expect(worker.terminate).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Pretty view timed out. Raw text is unchanged.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    worker.reply({ status: "ready", text: "late" });
    expect(viewOf().state.doc.toString()).toBe(raw);
  });
  it("rejects oversized input before creating a worker or sending its contents", () => {
    const text = " ".repeat(2_000_001);
    show(text);
    expect(PreviewWorker.all).toHaveLength(0);
    expect(viewOf().state.doc.toString()).toBe(text);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Pretty view is limited to 2 million characters. Raw text is unchanged.",
    );
    expect(screen.getByRole("button", { name: "Pretty" })).toBeDisabled();
  });
  it.each(["invalid", "outputLimit"] as const)("preserves raw text for an unavailable %s result", (status) => {
    show();
    PreviewWorker.all.at(-1)!.reply({ status });
    expect(viewOf().state.doc.toString()).toBe(raw);
    expect(screen.getByRole("status")).toHaveTextContent(status === "invalid" ? "Invalid JSON" : "display limit");
    expect(screen.getByRole("button", { name: "Pretty" })).toBeDisabled();
  });
  it("exposes display controls in the read-only window without Apply or editable Reformat", () => {
    const onApply = vi.fn();
    render(<JsonValueWindow title="JSON value" initial={raw} validate readOnly onApply={onApply} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Pretty" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reformat" })).toBeNull();
    PreviewWorker.all.at(-1)!.reply({ status: "ready", text: json.formatJson(raw) });
    fireEvent.keyDown(viewOf().contentDOM, { key: "Enter", metaKey: true });
    expect(onApply).not.toHaveBeenCalled();
  });
  it("keeps the Value panel and its window bound to the original readonly cell", () => {
    const text = ' \r\n{"n":900719925474099312345,"n":-0}\t';
    const onEdit = vi.fn();
    render(
      <DataView
        columns={[{ name: "payload", type: "jsonb" }]}
        rowCount={1}
        value={() => text}
        panel="value"
        onPanelChange={vi.fn()}
        onEdit={onEdit}
      />,
    );
    fireEvent.mouseDown(screen.getByRole("gridcell"), { button: 0 });
    expect(PreviewWorker.all.at(-1)!.postMessage).toHaveBeenCalledWith({ type: "preview", text });
    PreviewWorker.all.at(-1)!.reply({ status: "ready", text: json.formatJson(text) });
    fireEvent.click(screen.getByRole("button", { name: "Open in Window" }));
    expect(PreviewWorker.all.at(-1)!.postMessage).toHaveBeenCalledWith({ type: "preview", text });
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(onEdit).not.toHaveBeenCalled();
  });
  it("uses the original cell when an editable Value panel becomes readonly and restores editable formatting", () => {
    const text = ' \r\n{"n":900719925474099312345,"n":-0}\t';
    const value = () => text;
    const columns = [{ name: "payload", type: "jsonb" }];
    const props = { columns, rowCount: 1, value, panel: "value" as const, onPanelChange: vi.fn(), onEdit: vi.fn() };
    const rendered = render(<DataView {...props} editable />);
    fireEvent.mouseDown(screen.getByRole("gridcell"), { button: 0 });
    const doc = () => EditorView.findFromDOM(document.querySelector(".cm-content")!)!.state.doc.toString();
    expect(doc()).toBe(json.formatJson(text));
    rendered.rerender(<DataView {...props} editable={false} />);
    expect(PreviewWorker.all.at(-1)!.postMessage).toHaveBeenCalledWith({ type: "preview", text });
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(doc()).toBe(text);
    rendered.rerender(<DataView {...props} editable />);
    expect(doc()).toBe(json.formatJson(text));
    expect(props.onEdit).not.toHaveBeenCalled();
  });
  it("delegates even small readonly window validation to its worker", () => {
    const text = '{"value":1}';
    const parse = vi.spyOn(JSON, "parse");
    render(<JsonValueWindow title="JSON value" initial={text} validate readOnly onApply={vi.fn()} onClose={vi.fn()} />);
    expect(parse.mock.calls.some(([value]) => value === text)).toBe(false);
  });
  it.each(["text", "jsonb"])(
    "preserves a %s Value draft across temporary readonly access without committing it",
    (type) => {
      const text = type === "text" ? "stored value" : ' \r\n{"n":1}\t';
      const draft = type === "text" ? "unsaved draft" : '{"n":900719925474099312345,"n":-0}';
      const value = () => text;
      const props = {
        columns: [{ name: "payload", type }],
        rowCount: 1,
        value,
        panel: "value" as const,
        onPanelChange: vi.fn(),
        onEdit: vi.fn(),
      };
      const rendered = render(<DataView {...props} editable />);
      fireEvent.mouseDown(screen.getByRole("gridcell"), { button: 0 });
      const content = () => screen.getByRole("textbox", { name: "Value of payload" });
      if (type === "text") fireEvent.change(content(), { target: { value: draft } });
      else
        act(() => {
          const view = EditorView.findFromDOM(content())!;
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: draft } });
        });
      rendered.rerender(<DataView {...props} editable={false} />);
      if (type === "jsonb") {
        expect(PreviewWorker.all.at(-1)!.postMessage).toHaveBeenCalledWith({ type: "preview", text });
        fireEvent.click(screen.getByRole("button", { name: "Raw" }));
        expect(EditorView.findFromDOM(content())!.state.doc.toString()).toBe(text);
      }
      fireEvent.keyDown(content(), { key: "Enter", metaKey: true });
      expect(props.onEdit).not.toHaveBeenCalled();
      rendered.rerender(<DataView {...props} editable />);
      if (type === "text") expect(content()).toHaveValue(draft);
      else expect(EditorView.findFromDOM(content())!.state.doc.toString()).toBe(draft);
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(props.onEdit).toHaveBeenCalledWith(0, 0, draft);
    },
  );
  it("retains a window's separate JSON draft through a temporary readonly transition", () => {
    const text = ' \r\n{"n":1}\t';
    const draft = '{"n":900719925474099312345,"n":-0}';
    const value = () => text;
    const props = {
      columns: [{ name: "payload", type: "jsonb" }],
      rowCount: 1,
      value,
      panel: "value" as const,
      onPanelChange: vi.fn(),
      onEdit: vi.fn(),
    };
    const rendered = render(<DataView {...props} editable />);
    fireEvent.mouseDown(screen.getByRole("gridcell"), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Open in Window" }));
    const content = () => screen.getByRole("dialog").querySelector<HTMLElement>(".cm-content")!;
    act(() => {
      const view = EditorView.findFromDOM(content())!;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: draft } });
    });
    rendered.rerender(<DataView {...props} editable={false} />);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Raw" }));
    expect(EditorView.findFromDOM(content())!.state.doc.toString()).toBe(text);
    fireEvent.keyDown(content(), { key: "Enter", metaKey: true });
    expect(props.onEdit).not.toHaveBeenCalled();
    rendered.rerender(<DataView {...props} editable />);
    expect(EditorView.findFromDOM(content())!.state.doc.toString()).toBe(draft);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Apply" }));
    expect(props.onEdit).toHaveBeenCalledWith(0, 0, draft);
  });
  it.each([false, true])(
    "hides an invalid editable draft's error while showing original raw (window=%s)",
    (inWindow) => {
      const text = '{"n":1}';
      const props = {
        columns: [{ name: "payload", type: "jsonb" }],
        rowCount: 1,
        value: () => text,
        panel: "value" as const,
        onPanelChange: vi.fn(),
        onEdit: vi.fn(),
      };
      const rendered = render(<DataView {...props} editable />);
      fireEvent.mouseDown(screen.getByRole("gridcell"), { button: 0 });
      if (inWindow) fireEvent.click(screen.getByRole("button", { name: "Open in Window" }));
      const host = () => (inWindow ? screen.getByRole("dialog") : screen.getByRole("complementary"));
      const view = () => EditorView.findFromDOM(host().querySelector(".cm-content")!)!;
      act(() => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: '{"n":' } }));
      expect(within(host()).getByRole("button", { name: "Apply" })).toBeDisabled();
      rendered.rerender(<DataView {...props} editable={false} />);
      expect(within(host()).getAllByRole("status")).toHaveLength(1);
      expect(within(host()).getByRole("status")).toHaveTextContent("Preparing pretty view");
      rendered.rerender(<DataView {...props} editable />);
      expect(view().state.doc.toString()).toBe('{"n":');
      expect(within(host()).getByRole("button", { name: "Apply" })).toBeDisabled();
    },
  );
  it("discards an old editable draft when the source value is replaced", () => {
    const onChange = vi.fn();
    const rendered = render(<JsonValueEditor initial='{"n":1}' validate ariaLabel="JSON value" onChange={onChange} />);
    act(() => viewOf().dispatch({ changes: { from: 0, to: viewOf().state.doc.length, insert: '{"oldDraft":2}' } }));
    rendered.rerender(
      <JsonValueEditor initial='{"replacement":3}' validate ariaLabel="JSON value" onChange={onChange} />,
    );
    expect(viewOf().state.doc.toString()).toBe('{"replacement":3}');
    expect(onChange).toHaveBeenLastCalledWith('{"replacement":3}', null, false);
  });
});

describe("bounded JSON display formatting", () => {
  it("preserves numeric spellings, duplicate keys, strings and raw whitespace", () => {
    const text = ' \r\n{"n":900719925474099312345,"n":-0,"v":1.2300e+30,"s":"a\\n b"}\t';
    const result = json.previewJson(text);
    expect(result).toEqual({
      status: "ready",
      text: '{\n  "n": 900719925474099312345,\n  "n": -0,\n  "v": 1.2300e+30,\n  "s": "a\\n b"\n}',
    });
    expect(text.startsWith(" \r\n")).toBe(true);
  });
  it("checks the input bound before parsing and rejects whitespace expansion or malformed JSON", () => {
    const parse = vi.spyOn(JSON, "parse");
    expect(json.previewJson(" ".repeat(2_000_001))).toEqual({ status: "inputLimit" });
    expect(parse).not.toHaveBeenCalled();
    const deep = "[".repeat(100) + Array(25_000).fill("0").join(",") + "]".repeat(100);
    expect(json.previewJson(deep)).toEqual({ status: "outputLimit" });
    expect(json.previewJson('{"invalid":')).toEqual({ status: "invalid" });
  });
  it("dispatches readonly previews independently of existing editable worker operations", async () => {
    const host = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage: vi.fn() };
    vi.stubGlobal("self", host);
    await import("./jsonValue.worker");
    host.onmessage!({ data: { type: "preview", text: raw } } as MessageEvent);
    expect(host.postMessage).toHaveBeenLastCalledWith({ status: "ready", text: json.formatJson(raw) });
    host.onmessage!({ data: { type: "preview", text: " ".repeat(2_000_001) } } as MessageEvent);
    expect(host.postMessage).toHaveBeenLastCalledWith({ status: "inputLimit" });
    host.onmessage!({ data: { text: '{"n":1}', format: true } } as MessageEvent);
    expect(host.postMessage).toHaveBeenLastCalledWith({ text: '{\n  "n": 1\n}', error: null });
    host.onmessage!({ data: { text: '{"n":1}', format: false } } as MessageEvent);
    expect(host.postMessage).toHaveBeenLastCalledWith({ text: '{"n":1}', error: null });
  });
});
