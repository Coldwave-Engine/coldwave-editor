import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { useProject } from "@/platform/project";
import { useStart } from "./model";

const naming = {
  kind: "template",
  template: "cinder",
  name: "cinder",
  folder: "/Users/me/Games",
  problem: null,
} as never;
const project = (root: string) => ({ root, name: root.split("/").pop() }) as never;

it("a game opened from the start screen leaves no name asked for the finished game in front", () => {
  useStart.setState({ naming });
  useProject.setState({ project: project("/Users/me/Documents/arena") });
  expect(useStart.getState().naming).toBeNull();
});

it("back on the start screen, the name asked there stays", () => {
  useProject.setState({ project: project("/Users/me/Documents/arena") });
  useStart.setState({ naming });
  useProject.setState({ project: null });
  expect(useStart.getState().naming).toEqual(naming);
});
