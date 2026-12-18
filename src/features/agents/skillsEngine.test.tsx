import { describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AgentSkillSource, AgentSkillState, EngineSkill, EngineSkillFiles, ProjectInfo } from "@/bindings";
import { useProject } from "@/platform/project";
import reference from "../../../crates/ide-engine/tests/fixtures/skills/list-newer.json";
import ports from "../../../crates/ide-engine/tests/fixtures/skills/ports-new.json";
import added from "../../../crates/ide-engine/tests/fixtures/skills/port-add.json";
import removed from "../../../crates/ide-engine/tests/fixtures/skills/port-remove.json";
import removedCore from "../../../crates/ide-engine/tests/fixtures/skills/remove.json";
import addedCore from "../../../crates/ide-engine/tests/fixtures/skills/add.json";
import addKept from "../../../crates/ide-engine/tests/fixtures/skills/add-kept.json";
import kept from "../../../crates/ide-engine/tests/fixtures/skills/remove-kept.json";
import old from "../../../crates/ide-engine/tests/fixtures/skills/old-refused.json";

const calls: { command: string; args: unknown }[] = [];
let catalog: EngineSkill[] | null = [];
let failure: string | null = null;
let listFailure = "E0501";
let installResult: EngineSkillFiles;
let removeResult: EngineSkillFiles;
let listing: Promise<unknown> | null = null;
const ok = (data: unknown) => Promise.resolve({ status: "ok", data });
const error = (message: string) => Promise.resolve({ status: "error", error: { kind: "unavailable", message } });
vi.mock("@/platform/ipc", async (real) => {
  const ipc = await real<typeof import("@/platform/ipc")>();
  return {
    ...ipc,
    commands: {
      ...ipc.commands,
      engineSkillsList: () => listing ?? (catalog ? ok(catalog) : error(listFailure)),
      engineSkillsInstall: (names: string[]) => {
        calls.push({ command: "install", args: names });
        return failure ? error(failure) : ok(installResult);
      },
      engineSkillsRemove: (name: string) => {
        calls.push({ command: "remove", args: name });
        return failure ? error(failure) : ok(removeResult);
      },
    },
  };
});

import { folderOf, readEngineSkills, useEngineSkills } from "./skillsEngine";
import { SkillsCalm } from "./SkillsCalm";
import { resolveSessionSkills } from "./skillsModel";

const state = (name: string, source: AgentSkillSource): AgentSkillState => ({
  skill: { name, description: `${name}: what it is for`, path: `/skills/${name}`, source, valid: true, warnings: [] },
  mode: "auto",
  origin: "none",
});
const fromGame = (record: { stdout: string }): EngineSkill[] =>
  (JSON.parse(record.stdout) as EngineSkill[]).map((s) => ({
    ...s,
    files: s.files.map((file) => `.claude/skills/${file}`),
  }));
const CATALOG = [...fromGame(reference), ...fromGame(ports)];
const show = (query = "", skills = [state("frost-core", "claudeWorkspace")]) =>
  render(<SkillsCalm resolved={resolveSessionSkills(skills)} query={query} onToggle={() => {}} />);
const idle = () => waitFor(() => expect(useEngineSkills.getState().busy).toBeNull());

beforeEach(() => {
  cleanup();
  calls.length = 0;
  catalog = CATALOG;
  listing = null;
  failure = null;
  listFailure = old.stderr.split("\n")[0]!;
  installResult = JSON.parse(added.stdout);
  removeResult = JSON.parse(removed.stdout);
  useEngineSkills.setState({ catalog: null, loaded: false, error: null, busy: null, said: {} });
});

describe("the engine's recorded skills answers in the popup", () => {
  it("uses each skill's common folder", () => {
    expect(folderOf(CATALOG.find((s) => s.name === "port-from-godot")!.files)).toBe(".claude/skills/port-from-godot/");
    expect(folderOf([])).toBeNull();
  });

  it("offers Update locally and Add from the catalog, with Undo only for files actually added", async () => {
    show();
    const offers = await screen.findByRole("group", { name: "The engine offers" });
    expect(screen.getByText(/newer in the engine/)).toBeTruthy();
    fireEvent.click(within(offers).getByRole("button", { name: "Add port-from-godot" }));
    await screen.findByText("added · 9 files in .claude/skills/port-from-godot/");
    await idle();
    expect(calls[0]).toEqual({ command: "install", args: ["port-from-godot"] });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await idle();
    expect(calls.at(-1)).toEqual({ command: "remove", args: "port-from-godot" });
    expect(useEngineSkills.getState().said["port-from-godot"]).toBeUndefined();
    installResult = JSON.parse(addKept.stdout);
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await screen.findByText(/updated · 0 files written · 1 edited here, kept/);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("Remove offers Undo to restore the engine's files", async () => {
    removeResult = JSON.parse(removedCore.stdout);
    installResult = JSON.parse(addedCore.stdout);
    catalog = CATALOG.map((s) => (s.name === "frost-core" ? { ...s, status: "same" } : s));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Remove frost-core" }));
    await screen.findByText(/removed · 1 file/);
    await idle();
    expect(calls[0]).toEqual({ command: "remove", args: "frost-core" });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText(/restored · 1 file written/);
    expect(calls.at(-1)).toEqual({ command: "install", args: ["frost-core"] });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("keeps edits on Remove and offers no Undo when it removed nothing", async () => {
    removeResult = JSON.parse(kept.stdout);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Remove frost-core" }));
    await screen.findByText(/removed · 0 files · 1 edited here, kept/);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a repeated Add that writes nothing cannot offer an Undo that would remove an existing skill", async () => {
    installResult = { written: [], kept: [] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add port-from-godot" }));
    await screen.findByText("added · 0 files in .claude/skills/port-from-godot/");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("one search matches every word across name and description", async () => {
    show("port scene", [state("my-port", "workspace")]);
    const found = await screen.findByRole("group", { name: "The catalog" });
    expect(within(found).getByRole("button", { name: "Add port-from-godot" })).toBeTruthy();
    expect(screen.queryByText("frost-core")).toBeNull();
    expect(screen.queryByText("my-port")).toBeNull();
  });

  it("a same-named skill for every project neither hides Add nor gets this game's Remove", async () => {
    show("frost-physics", [state("frost-physics", "user")]);
    expect(await screen.findByRole("button", { name: "Add frost-physics" })).toBeTruthy();
    const global = screen.getByRole("group", { name: "Every project" });
    expect(within(global).queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("r336 keeps local skills and one quiet line, even with no search", async () => {
    catalog = null;
    show("", [state("my-skill", "workspace")]);
    await screen.findByText("This engine does not list skills. Showing this game's skills.");
    expect(screen.getByText("my-skill")).toBeTruthy();
    expect(screen.queryByText(/E0501/)).toBeNull();
  });

  it("does not mistake a broken catalog for an old engine", async () => {
    catalog = null;
    listFailure = "invalid manifest";
    show();
    await screen.findByText("Could not read the engine's skills: invalid manifest");
  });

  it("a refused write stays on the row and can be retried", async () => {
    failure = "read only";
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add port-from-godot" }));
    await screen.findByText("Not written: read only");
    await idle();
    failure = null;
    fireEvent.click(screen.getByRole("button", { name: "Add port-from-godot" }));
    await screen.findByText("added · 9 files in .claude/skills/port-from-godot/");
  });

  it("holds all writes disabled until the refreshed engine list arrives", async () => {
    show();
    const add = await screen.findByRole("button", { name: "Add port-from-godot" });
    let reply!: (value: unknown) => void;
    listing = new Promise((resolve) => {
      reply = resolve;
    });
    fireEvent.click(add);
    await screen.findByText("added · 9 files in .claude/skills/port-from-godot/");
    const other = screen.getByRole("button", { name: "Add port-from-defold" });
    expect(other).toBeDisabled();
    fireEvent.click(other);
    expect(calls).toHaveLength(1);
    reply({ status: "ok", data: CATALOG });
    await idle();
    expect(other).toBeEnabled();
  });

  it("a refused Undo of Remove can be retried", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Remove frost-core" }));
    await idle();
    failure = "read only";
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText(/Not written: read only/);
    await idle();
    failure = null;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText(/restored · 9 files written/);
  });

  it("discards a late catalog and Undo when the game changes", async () => {
    let reply!: (value: unknown) => void;
    listing = new Promise((resolve) => {
      reply = resolve;
    });
    const pending = readEngineSkills();
    useEngineSkills.setState({ said: { "frost-core": { ok: true, line: "removed", added: false, removed: true } } });
    useProject.setState({ project: { root: "/another-game" } as ProjectInfo });
    reply({ status: "ok", data: CATALOG });
    await pending;
    expect(useEngineSkills.getState().catalog).toBeNull();
    expect(useEngineSkills.getState().said).toEqual({});
  });
});
