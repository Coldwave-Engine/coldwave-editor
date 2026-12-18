import { describe, expect, it } from "vitest";
import { tx } from "@/platform/i18n";
import { oneChangeWords, reloadWords } from "./markWords";

describe("the rail's words for a decision and a script loaded", () => {
  it("say one change in a file when only one of its changes was decided", () => {
    expect(oneChangeWords({ kind: "putBack", files: ["main.luau"], did: "change" }, tx)).toBe(
      "You put back one change in main.luau",
    );
    expect(oneChangeWords({ kind: "kept", files: ["main.luau"], did: "change" }, tx)).toBe(
      "You kept one change in main.luau",
    );
    // A whole file, or files, decided: not these words.
    expect(oneChangeWords({ kind: "putBack", files: ["main.luau"] }, tx)).toBeNull();
    expect(oneChangeWords({ kind: "unkept", files: ["main.luau"], did: "change" }, tx)).toBeNull();
  });

  it("say a script just made by the person is made, not changed", () => {
    const made = [{ kind: "fileAdded", files: ["wind.luau"] }];
    const first = { number: 3, script: "wind.luau", ok: true };
    expect(reloadWords(first, [first], made, false, tx)).toEqual({ label: "You made wind.luau", you: true });
    // Loaded again after it was made: changed, as any script.
    const again = { number: 4, script: "wind.luau", ok: true };
    expect(reloadWords(again, [first, again], made, false, tx)).toEqual({ label: "wind.luau changed", you: false });
    // Not made here: changed; saved by the person: they changed it; one that did not load says so.
    const other = { number: 5, script: "main.luau", ok: true };
    expect(reloadWords(other, [other], made, false, tx).label).toBe("main.luau changed");
    expect(reloadWords(other, [other], made, true, tx)).toEqual({ label: "You changed main.luau", you: true });
    expect(reloadWords({ ...first, ok: false }, [first], made, false, tx).label).toBe("wind.luau did not load");
  });

  it("say a script loaded under the name a rename gave it is renamed, not changed", () => {
    const first = { number: 6, script: "rules.luau", ok: true };
    const was = (script: string) => (script === "rules.luau" ? "main.luau" : null);
    expect(reloadWords(first, [first], [], false, tx, was)).toEqual({
      label: "main.luau renamed to rules.luau",
      you: true,
    });
    // Loaded again after that: changed, as any script.
    const again = { number: 7, script: "rules.luau", ok: true };
    expect(reloadWords(again, [first, again], [], false, tx, was).label).toBe("rules.luau changed");
  });
});
