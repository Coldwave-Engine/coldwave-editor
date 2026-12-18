import { describe, expect, it } from "vitest";
import type { BranchInfo } from "@/bindings";
import { repositoryNow } from "./RepoCrumb";

const branch = (over: Partial<BranchInfo>): BranchInfo => ({
  head: "main",
  headCommit: "bf1e6fae0c0ffee0",
  upstream: "origin/main",
  ahead: 0,
  behind: 0,
  operation: null,
  ...over,
});

describe("what the bar says of the game's repository", () => {
  it("says nothing when the folder is not a repository, whatever was read before", () => {
    expect(repositoryNow({ available: false, branch: null })).toBeNull();
    expect(repositoryNow({ available: false, branch: branch({}) })).toBeNull();
    expect(repositoryNow({ available: true, branch: null })).toBeNull();
  });

  it("names the branch, what waits to be pushed and what there is to bring in", () => {
    expect(repositoryNow({ available: true, branch: branch({ ahead: 1, behind: 2 }) })).toEqual({
      name: "main",
      onBranch: true,
      toPush: 1,
      toBringIn: 2,
    });
  });

  it("counts what Push would send, not the distance to the tracked branch, when the two differ", () => {
    const outgoing = { remote: "origin", branch: "main", reference: "refs/remotes/origin/main", count: 3 };
    expect(repositoryNow({ available: true, branch: branch({ ahead: 1, outgoing }) })?.toPush).toBe(3);
  });

  it("stands a detached commit's short id in for the branch's name", () => {
    expect(repositoryNow({ available: true, branch: branch({ head: null }) })).toMatchObject({
      name: "bf1e6fa",
      onBranch: false,
    });
  });
});
