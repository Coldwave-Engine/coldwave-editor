// @vitest-environment node
import { describe, expect, it } from "vitest";
import { crates, noticesText, npmPackages, type Package } from "./release-notices.ts";

const pkg = (id: string, kinds = ["lib"]) => ({
  id,
  name: id,
  version: "1.0.0",
  license: "MIT",
  manifest_path: `/reg/${id}/Cargo.toml`,
  targets: [{ kind: kinds }],
});

describe("crates", () => {
  it("walks the app's normal dependencies, leaving out the workspace, build scripts' and macros'", () => {
    const metadata = {
      packages: [
        pkg("app"),
        pkg("ours"),
        pkg("serde"),
        pkg("itoa"),
        pkg("cc"),
        pkg("derive", ["proc-macro"]),
        pkg("syn"),
      ],
      workspace_members: ["app", "ours"],
      resolve: {
        root: "app",
        nodes: [
          {
            id: "app",
            deps: [
              { pkg: "ours", dep_kinds: [{ kind: null }] },
              { pkg: "cc", dep_kinds: [{ kind: "build" }] },
              { pkg: "derive", dep_kinds: [{ kind: null }] },
            ],
          },
          { id: "ours", deps: [{ pkg: "serde", dep_kinds: [{ kind: null }] }] },
          { id: "serde", deps: [{ pkg: "itoa", dep_kinds: [{ kind: "dev" }, { kind: null }] }] },
          { id: "derive", deps: [{ pkg: "syn", dep_kinds: [{ kind: null }] }] },
        ],
      },
    };
    expect(
      crates(metadata)
        .map((c) => c.name)
        .sort(),
    ).toEqual(["itoa", "serde"]);
    expect(crates(metadata)[0]).toMatchObject({ kind: "crate", version: "1.0.0", license: "MIT", dir: "/reg/serde" });
  });
});

describe("npmPackages", () => {
  it("lists each version of each package under its licence", () => {
    const listed = {
      MIT: [{ name: "react", versions: ["19.0.0"], paths: ["/nm/react"] }],
      ISC: [{ name: "a", versions: ["1", "2"], paths: ["/nm/a1", "/nm/a2"] }],
    };
    expect(npmPackages(listed)).toEqual([
      { kind: "npm", name: "react", version: "19.0.0", license: "MIT", dir: "/nm/react" },
      { kind: "npm", name: "a", version: "1", license: "ISC", dir: "/nm/a1" },
      { kind: "npm", name: "a", version: "2", license: "ISC", dir: "/nm/a2" },
    ]);
  });
});

describe("noticesText", () => {
  it("lists every package and gives each licence text once, with whose it is", () => {
    const packages: Package[] = [
      { kind: "crate", name: "b", version: "1", license: "MIT", dir: "b" },
      { kind: "crate", name: "a", version: "2", license: "MIT", dir: "a" },
      { kind: "npm", name: "react", version: "19", license: "MIT", dir: "react" },
      { kind: "crate", name: "bare", version: "3", license: "Zlib", dir: "bare" },
    ];
    const files: Record<string, { file: string; text: string }[]> = {
      a: [{ file: "LICENSE", text: "MIT text" }],
      b: [{ file: "LICENSE-MIT", text: "MIT text" }],
      react: [{ file: "LICENSE", text: "React's" }],
      bare: [],
    };
    const text = noticesText(packages, (dir) => files[dir]!);
    expect(text).toContain("## Rust crates (3)\n\n- a 2: MIT\n- b 1: MIT\n- bare 3: Zlib");
    expect(text).toContain("## npm packages (1)\n\n- react 19: MIT");
    expect(text).toContain("### a 2 (LICENSE), b 1 (LICENSE-MIT)\n\n```text\nMIT text\n```");
    expect(text.match(/MIT text/g)).toHaveLength(1);
    expect(text).toContain("their licence is named above)\n\nbare 3");
  });
});
