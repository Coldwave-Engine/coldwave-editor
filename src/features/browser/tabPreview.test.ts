import { describe, expect, it, vi } from "vitest";
import { browserTabTooltip, sameBrowserTabPreview } from "./tabPreview";
import type { BrowserEntry } from "./store";
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));
const entry = {
  source: { mode: "private" },
  target: {
    title: "Cached page",
    url: "https://user:password@example.test/path?token=secret#private",
    state: "ready",
    profileMode: "private",
  },
} as BrowserEntry;
describe("Browser cached tooltip metadata", () => {
  it("omits credentials/query/hash and exposes only cached status", () => {
    expect(browserTabTooltip(entry)).toEqual(
      expect.objectContaining({
        title: "Cached page",
        badge: "Private",
        description: "https://example.test/path\nReady",
      }),
    );
    expect(JSON.stringify(browserTabTooltip({ ...entry, error: "secret backend diagnostic" }))).not.toContain("secret");
  });
  it.each(["javascript:alert(1)", "data:text/html,private", "file:///private/path", "invalid user input"])(
    "does not expose unsupported address %s",
    (url) => {
      expect(browserTabTooltip({ ...entry, target: { ...entry.target!, url } }).description).toBe("Ready");
    },
  );
  it("has an honest metadata-only fallback before a page or capture exists", () => {
    expect(browserTabTooltip(undefined)).toEqual({
      title: "Browser",
      badge: "Session",
      description: "Not opened",
      previewImage: undefined,
      previewLabel: undefined,
    });
  });
  it("ignores geometry churn while noticing cached content and profile changes", () => {
    expect(sameBrowserTabPreview(entry, { ...entry, busy: true })).toBe(true);
    expect(
      sameBrowserTabPreview(entry, {
        ...entry,
        target: { ...entry.target!, bounds: { x: 0, y: 0, width: 1, height: 1, visible: false } },
      }),
    ).toBe(true);
    for (const field of [
      { title: "Other" },
      { url: "http://localhost/other" },
      { state: "closed" as const },
      { profileMode: "workspace" as const },
    ])
      expect(sameBrowserTabPreview(entry, { ...entry, target: { ...entry.target!, ...field } })).toBe(false);
  });
});
