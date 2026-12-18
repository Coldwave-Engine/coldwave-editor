import { describe, expect, it, vi } from "vitest";
import { fileTabTooltip } from "./tabPreview";
import type { DocMeta } from "../model/document";
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));
describe("cached file tab metadata", () => {
  const meta = { language: "typescript", encoding: "UTF-8", dirty: true, readOnly: true } as DocMeta;
  it("uses already-loaded metadata, including modified/read-only state", () => {
    expect(fileTabTooltip("index.ts", "/project/index.ts", meta, true)).toEqual({
      title: "index.ts",
      description: "/project/index.ts\ntypescript\nUTF-8",
      badge: "Modified · Read-only",
    });
  });
  it("respects full-path preference and handles an unloaded document without acquiring it", () => {
    expect(fileTabTooltip("index.ts", "/private/project/index.ts", meta, false).description).toBe("typescript\nUTF-8");
    expect(fileTabTooltip("index.ts", "/private/project/index.ts", undefined, false)).toEqual({
      title: "index.ts",
      description: "",
      badge: undefined,
    });
  });
});
