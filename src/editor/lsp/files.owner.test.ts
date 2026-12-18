import { expect, it, vi } from "vitest";
const read = vi.hoisted(() => vi.fn<(path: string) => Promise<string>>());
vi.mock("@/editor/api", () => ({ editorsFor: () => [] }));
vi.mock("@/platform/ipc", () => ({
  call: (p: Promise<unknown>) => p,
  commands: { fsReadText: read },
  isTauri: () => true,
}));
vi.mock("@/platform/virtualDocs", () => ({ isVirtualUri: () => false, virtualDocument: vi.fn() }));
import { readManyFileLines } from "./files";

it("stops queued file-label requests before they can use a successor route", async () => {
  const resolvers: Array<(text: string) => void> = [];
  read.mockImplementation((path) =>
    path === "a" || path === "b"
      ? new Promise((resolve) => resolvers.push(resolve))
      : Promise.resolve("successor lines"),
  );
  let current = true;
  const pending = readManyFileLines(["a", "b", "c", "d", "e"], 2, () => current);
  expect(read.mock.calls.map(([path]) => path)).toEqual(["a", "b"]);
  current = false;
  resolvers.forEach((resolve) => resolve("old lines"));
  expect((await pending).size).toBe(0);
  expect(read.mock.calls.map(([path]) => path)).toEqual(["a", "b"]);
});
