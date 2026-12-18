import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AgentSkillMode, AgentSkillSource, AgentSkillState } from "@/bindings";
import { resolveSessionSkills } from "./skillsModel";
import { SkillsCalm, skillPlace } from "./SkillsCalm";

const state = (name: string, source: AgentSkillSource, mode: AgentSkillMode): AgentSkillState => ({
  skill: { name, description: `${name}: what it is for`, path: `/skills/${name}`, source, valid: true, warnings: [] },
  mode,
  origin: mode === "off" ? "user" : "none",
});

describe("Skills in a game, calm", () => {
  it("groups by where a skill's folder is", () => {
    expect(skillPlace("workspace")).toBe("folder");
    expect(skillPlace("claudeWorkspace")).toBe("folder");
    expect(skillPlace("claudeUser")).toBe("everywhere");
    expect(skillPlace("user")).toBe("everywhere");
    expect(skillPlace("plugin")).toBe("plugin");
  });

  it("this game's folder first, then every project; a name over its description, a switch, no mode pills", () => {
    const onToggle = vi.fn();
    const resolved = resolveSessionSkills([
      state("optimize", "claudeWorkspace", "auto"),
      state("verify", "workspace", "slashOnly"),
      state("impeccable", "user", "off"),
    ]);
    render(<SkillsCalm resolved={resolved} query="" onToggle={onToggle} />);
    const groups = screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"));
    expect(groups).toEqual(["This game's folder", "Every project"]);
    const folder = within(screen.getByRole("group", { name: "This game's folder" }));
    expect(folder.getByText("optimize: what it is for")).toBeTruthy();
    expect(screen.queryByText("Auto")).toBeNull();
    expect(screen.queryByText("/Slash")).toBeNull();
    const off = screen.getByRole("switch", { name: "Use impeccable in this conversation" });
    expect(off.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("switch", { name: "Use optimize in this conversation" }));
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ name: "optimize" }), false);
  });

  it("a filter that finds nothing says so", () => {
    render(
      <SkillsCalm
        resolved={resolveSessionSkills([state("optimize", "workspace", "auto")])}
        query="zzz"
        onToggle={() => {}}
      />,
    );
    expect(screen.getByText("No skill by that name.")).toBeTruthy();
  });
});
