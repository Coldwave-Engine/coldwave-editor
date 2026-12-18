import { lazyEditorExtension } from "@/editor/api";
import { afterEach, expect, expectTypeOf, it, vi } from "vitest";
import { EditorState, StateEffect, Facet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useRemote } from "@/platform/remote";
import { useProject } from "@/platform/project";
import { lazyEditorCommand } from "./lazyCommand";

let view: EditorView;
const originalProject = useProject.getState();
const originalRemote = useRemote.getState();
afterEach(() => {
  view?.destroy();
  useProject.setState(originalProject, true);
  useRemote.setState(originalRemote, true);
});
function fixture() {
  view = new EditorView({ state: EditorState.create({ doc: "before" }), parent: document.body });
  const run = vi.fn((target: EditorView, value: string) =>
    target.dispatch({ changes: { from: 0, to: target.state.doc.length, insert: value } }),
  );
  let resolve!: (fn: typeof run) => void;
  const pending = new Promise<typeof run>((done) => {
    resolve = done;
  });
  const load = vi.fn(() => pending);
  return { run, load, release: () => resolve(run), command: lazyEditorCommand(load) };
}
it("does not load an implementation until the action executes and keeps its arguments", async () => {
  const f = fixture();
  expect(f.load).not.toHaveBeenCalled();
  const action = f.command(view, "requested");
  expect(view.state.doc.toString()).toBe("before");
  f.release();
  await action;
  expect(f.run).toHaveBeenCalledExactlyOnceWith(view, "requested");
  expect(view.state.doc.toString()).toBe("requested");
});
it.each(["edit", "selection", "project", "opening", "remote", "destroy"])(
  "does not apply a held action after %s changes its context",
  async (change) => {
    const f = fixture();
    const action = f.command(view, "must not apply");
    if (change === "edit") view.dispatch({ changes: { from: 0, insert: "new " } });
    if (change === "selection") view.dispatch({ selection: { anchor: 2 } });
    if (change === "project") useProject.setState({ project: { root: "/successor" } as never });
    if (change === "remote") useRemote.setState({ session: { id: "replacement" } as never });
    if (change === "opening") useProject.setState({ opening: true });
    if (change === "destroy") view.destroy();
    f.release();
    await action;
    expect(f.run).not.toHaveBeenCalled();
  },
);

it("allows harmless extension configuration while retaining the exact document and selection", async () => {
  const f = fixture();
  const action = f.command(view, "requested");
  view.dispatch({ effects: StateEffect.appendConfig.of([]) });
  f.release();
  await action;
  expect(f.run).toHaveBeenCalledOnce();
});

it("waits for a cold view extension before applying its first command", async () => {
  const marker = Facet.define<boolean, boolean>({ combine: (values) => values.includes(true) });
  let release!: () => void;
  const loading = new Promise<void>((resolve) => {
    release = resolve;
  });
  const extension = lazyEditorExtension(
    () => true,
    async () => {
      await loading;
      return () => marker.of(true);
    },
  );
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      extensions: extension({ doc: 1, path: "/a", language: "text", uiMode: null, readOnly: false }),
    }),
  });
  const run = vi.fn((v: EditorView) => expect(v.state.facet(marker)).toBe(true));
  const action = lazyEditorCommand(async () => run)(view);
  await Promise.resolve();
  expect(run).not.toHaveBeenCalled();
  release();
  await action;
  expect(run).toHaveBeenCalledOnce();
});

it("does not load or run a command while a project transition is already in progress", async () => {
  const f = fixture();
  useProject.setState({ opening: true });
  await f.command(view, "must not apply");
  expect(f.load).not.toHaveBeenCalled();
  expect(f.run).not.toHaveBeenCalled();
});

it("preserves a loaded command result and its type", async () => {
  fixture();
  const command = lazyEditorCommand(async () => async (_view: EditorView) => ({ formatted: true }));
  const result = command(view);
  expectTypeOf(result).toEqualTypeOf<Promise<{ formatted: boolean } | undefined>>();
  expect(await result).toEqual({ formatted: true });
});
