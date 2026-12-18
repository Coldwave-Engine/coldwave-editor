import { describe, expect, it } from "vitest";
import type { AgentPermissionOption } from "@/bindings";
import { permissionButtons } from "./AskCard";

const option = (id: string, name: string, kind: string) => ({ id, name, kind }) as unknown as AgentPermissionOption;

describe("a permission's answers never stand twice (walk A3)", () => {
  it("answers two ways to refuse with one Not now", () => {
    const buttons = permissionButtons([
      option("n1", "Reject", "reject_once"),
      option("n2", "No, and tell the agent what to do differently", "reject_once"),
      option("a", "Yes, and don't ask again for commands that start with python3 -c", "allow_always"),
      option("y", "Allow once", "allow_once"),
    ]);
    expect(buttons.map((b) => b.label)).toEqual([
      "Not now",
      "Yes, and don't ask again for commands that start with python3 -c",
      "Allow once",
    ]);
  });
});
