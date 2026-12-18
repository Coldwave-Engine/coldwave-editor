import { describe, expect, it, vi } from "vitest";
import { previewUrl, surfaceBounds, viewportDimension } from "./geometry";
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));

describe("browser geometry and URLs", () => {
  it("keeps a requested device inside the actual native slot without a fake scale", () => {
    expect(
      surfaceBounds({ x: 50, y: 80, width: 500, height: 320 }, { enabled: true, width: 1024, height: 768 }, true),
    ).toEqual({ x: 50, y: 80, width: 500, height: 320, visible: true });
    expect(
      surfaceBounds({ x: 50, y: 80, width: 500, height: 320 }, { enabled: true, width: 390, height: 844 }, false),
    ).toEqual({ x: 105, y: 80, width: 390, height: 320, visible: false });
  });
  it("rejects empty and invalid dimensions and hides empty slots", () => {
    expect(viewportDimension("", 390)).toBe(390);
    expect(viewportDimension("999999", 390)).toBe(390);
    expect(
      surfaceBounds({ x: 0, y: 0, width: 0, height: 0 }, { enabled: false, width: 390, height: 844 }, true).visible,
    ).toBe(false);
  });
  it("normalizes local URLs and rejects remote URLs, credentials and executable schemes", () => {
    expect(previewUrl(" localhost:5173/test ")).toBe("http://localhost:5173/test");
    expect(previewUrl("http://[::1]:4000")).toBe("http://[::1]:4000/");
    for (const url of [
      "https://example.com",
      "http://localhost.example.com",
      "http://user:secret@localhost",
      "file:///tmp/page.html",
      "javascript:alert(1)",
      "",
    ])
      expect(() => previewUrl(url)).toThrow();
  });
});
