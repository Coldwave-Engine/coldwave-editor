import { describe, expect, it } from "vitest";
import { isShellStep, shellOf } from "./ShellStep";

describe("a ! command's step", () => {
  it("reads the command, its lines and its exit code as the host wrote them", () => {
    expect(shellOf({ title: "! frost check game.toml", status: "failed", output: "a\nb\nExit code 2" })).toEqual({
      command: "frost check game.toml",
      lines: ["a", "b"],
      code: 2,
    });
  });

  it("a command that passed has exit code 0; one that wrote nothing has no lines; a stopped one no code", () => {
    expect(shellOf({ title: "! ls", status: "completed", output: "" })).toEqual({ command: "ls", lines: [], code: 0 });
    expect(shellOf({ title: "! sleep 9", status: "failed", output: "Terminated" }).code).toBeNull();
  });

  it("is the person's when the host named it shell-", () => {
    expect(isShellStep({ id: "shell-1f2e" })).toBe(true);
    expect(isShellStep({ id: "toolu_01" })).toBe(false);
  });
});
