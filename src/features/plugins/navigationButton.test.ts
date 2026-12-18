import { beforeEach, expect, it, vi } from "vitest";
import type { ListPopupItem } from "@/editor/lsp/popupStore";
import type { Location } from "@/platform/ipc";

const calls = vi.hoisted(() => ({
  wait: () => Promise.resolve(),
  imported: vi.fn(),
  navigate: vi.fn(async (_target: unknown) => {}),
  items: vi.fn<(...args: unknown[]) => Promise<ListPopupItem[]>>(async () => []),
  popup: vi.fn(),
  run: vi.fn(),
}));
vi.mock("@/editor/lsp/popupStore", () => ({ openPopup: calls.popup }));
vi.mock("@/ui/icons", async (original) => {
  const actual = await original<typeof import("@/ui/icons")>();
  return { ...actual, gutterIconMarkup: () => "", isIconName: () => true };
});

const target: Location = { path: "/a/Target.ts", range: { start: { line: 0, col: 0 }, end: { line: 0, col: 2 } } };
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  calls.wait = () => Promise.resolve();
  calls.items.mockReset().mockResolvedValue([{ id: "0", label: "Target", run: calls.run }]);
  vi.doMock("@/editor/lsp/navigation", async () => {
    calls.imported();
    await calls.wait();
    return { navigateTo: calls.navigate, locationItems: calls.items };
  });
  document.body.replaceChildren();
});
async function setup(count = 1) {
  const { useProject } = await import("@/platform/project");
  const { useRemote } = await import("@/platform/remote");
  const { navigationButton } = await import("./navigationButton");
  useProject.setState({ project: { root: "/a" } as never, opening: false });
  useRemote.setState({ session: null });
  const button = navigationButton(
    Array.from({ length: count }, (_, i) => ({ ...target, path: `/a/Target${i}.ts` })),
    "arrow-right",
  );
  document.body.append(button);
  return { button, useProject, useRemote };
}

it.each([1, 2])("does not load or dispatch %i targets while project routing is already changing", async (count) => {
  const { button, useProject } = await setup(count);
  useProject.setState({ opening: true });
  button.click();
  await turn();
  expect(calls.imported).not.toHaveBeenCalled();
  expect(calls.navigate).not.toHaveBeenCalled();
  expect(calls.items).not.toHaveBeenCalled();
});

it.each(["opening", "remote"] as const)("rejects a single-target import completed after %s changed", async (change) => {
  const delayed = gate();
  calls.wait = () => delayed.promise;
  const { button, useProject, useRemote } = await setup();
  button.click();
  await vi.waitFor(() => expect(calls.imported).toHaveBeenCalledOnce());
  if (change === "opening") useProject.setState({ opening: true });
  else useRemote.setState({ session: { root: "/b" } as never });
  delayed.resolve();
  await turn();
  expect(calls.navigate).not.toHaveBeenCalled();
});

it("rejects multiple-target work after a held import sees a changed route", async () => {
  const delayed = gate();
  calls.wait = () => delayed.promise;
  const { button, useRemote } = await setup(2);
  button.click();
  await vi.waitFor(() => expect(calls.imported).toHaveBeenCalledOnce());
  useRemote.setState({ session: { root: "/b" } as never });
  delayed.resolve();
  await turn();
  expect(calls.items).not.toHaveBeenCalled();
  expect(calls.popup).not.toHaveBeenCalled();
});

it("does not publish a chooser whose labels completed after routing changed", async () => {
  const delayed = gate();
  calls.items.mockImplementationOnce(async () => {
    await delayed.promise;
    return [{ id: "0", label: "Target", run: calls.run }];
  });
  const { button, useProject } = await setup(2);
  button.click();
  await vi.waitFor(() => expect(calls.items).toHaveBeenCalledOnce());
  useProject.setState({ opening: true });
  delayed.resolve();
  await turn();
  expect(calls.popup).not.toHaveBeenCalled();
});

it.each(["opening", "remote"] as const)("does not run a published chooser item after %s changes", async (change) => {
  const { button, useProject, useRemote } = await setup(2);
  button.click();
  await vi.waitFor(() => expect(calls.popup).toHaveBeenCalledOnce());
  const item = calls.popup.mock.calls[0]![0].items[0] as ListPopupItem;
  if (change === "opening") useProject.setState({ opening: true });
  else useRemote.setState({ session: { root: "/b" } as never });
  await item.run();
  expect(calls.run).not.toHaveBeenCalled();
});

it("still navigates immediately after its current-owner import completes", async () => {
  const delayed = gate();
  calls.wait = () => delayed.promise;
  const { button } = await setup();
  button.click();
  await vi.waitFor(() => expect(calls.imported).toHaveBeenCalledOnce());
  expect(calls.navigate).not.toHaveBeenCalled();
  delayed.resolve();
  await vi.waitFor(() => expect(calls.navigate).toHaveBeenCalledWith({ ...target, path: "/a/Target0.ts" }));
});
