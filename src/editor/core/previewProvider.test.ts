import { afterEach, expect, it, vi } from "vitest";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { createMemoryBackend } from "./backend";
import { createPreviewProvider } from "./previewProvider";
import * as preview from "./cm/preview";

const initialProject = useProject.getState();
const initialRemote = useRemote.getState();
afterEach(() => {
  useProject.setState(initialProject, true);
  useRemote.setState(initialRemote, true);
});
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it.each(["opening", "remote", "project", "dispose"] as const)(
  "does not dispatch a cold preview after %s invalidates its owner",
  async (change) => {
    const delayed = gate();
    let live = true;
    const backend = createMemoryBackend();
    const mode = vi.spyOn(backend, "languageOf");
    const provider = createPreviewProvider(
      () => undefined,
      backend,
      () => live,
      async () => {
        await delayed.promise;
        return preview;
      },
    );
    const pending = provider("/a/file.txt");
    if (change === "opening") useProject.setState({ opening: true });
    else if (change === "remote") useRemote.setState({ session: { root: "/b" } as never });
    else if (change === "project") useProject.setState({ project: { root: "/b" } as never });
    else live = false;
    delayed.resolve();
    expect(await pending).toEqual([]);
    expect(mode).not.toHaveBeenCalled();
  },
);

it("suppresses a preview result that settles after owner disposal", async () => {
  const delayed = gate();
  let live = true;
  const backend = createMemoryBackend();
  const mode = vi.spyOn(backend, "languageOf").mockImplementation(async () => {
    await delayed.promise;
    return { language: "plaintext" };
  });
  const provider = createPreviewProvider(
    () => undefined,
    backend,
    () => live,
    async () => preview,
  );
  const pending = provider("/a/file.txt");
  await vi.waitFor(() => expect(mode).toHaveBeenCalledWith("/a/file.txt", undefined));
  live = false;
  delayed.resolve();
  expect(await pending).toEqual([]);
});

it("keeps a current-owner preview and its editable flag", async () => {
  const backend = createMemoryBackend();
  const render = vi.fn(preview.previewExtensions);
  const provider = createPreviewProvider(
    () => undefined,
    backend,
    () => true,
    async () => ({ previewExtensions: render }),
  );
  expect(await provider("/a/file.txt", true)).not.toEqual([]);
  expect(render).toHaveBeenCalledWith("/a/file.txt", undefined, backend, true);
});
