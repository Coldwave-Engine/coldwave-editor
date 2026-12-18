import { describe, expect, it } from "vitest";
import { agoWords, forgetSeen, seenChange } from "./seenChanges";

const tx = (s: TemplateStringsArray, ...v: unknown[]) =>
  s.reduce((o, p, i) => o + p + (i < v.length ? String(v[i]) : ""), "");

describe("when a change was seen", () => {
  it("knows nothing of a count found already there, and stamps the moment a new one is seen", () => {
    forgetSeen();
    expect(seenChange("copy:a", 3, 1000)).toBeNull();
    expect(seenChange("copy:a", 3, 2000)).toBeNull();
    expect(seenChange("copy:a", 4, 5000)).toBe(5000);
    expect(seenChange("copy:a", 4, 9000)).toBe(5000);
    expect(seenChange("copy:b", null, 9000)).toBeNull();
  });
  it("says it in seconds, then minutes, then not at all", () => {
    expect(agoWords(1000, 5000, tx)).toBe("changed 4 s ago");
    expect(agoWords(0, 12 * 60_000, tx)).toBe("changed 12 min ago");
    expect(agoWords(0, 2 * 3_600_000, tx)).toBeNull();
    expect(agoWords(null, 5000, tx)).toBeNull();
  });
});
