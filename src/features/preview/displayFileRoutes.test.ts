import { describe, expect, it } from "vitest";
import type { OpenEditorTab } from "@/workbench/contributions";
import { displayFileRows } from "./displayFileRoutes";
const tab = (path: string, kind = "image", key = path): OpenEditorTab => ({
  input: { path, key, kind },
  title: path.split("/").at(-1)!,
  icon: "file",
  lastActive: 1,
});
const kinds = new Set(["image", "pluginEditor", "pluginContent", "file", "binary"]);
describe("Display viewer routing", () => {
  it("reuses live image and custom-editor inputs, including generated local previews", () => {
    const rows = displayFileRows(
      [tab("/p/a.png"), tab("/p/a.atelier.json", "pluginEditor"), tab("/p/generated.svg", "pluginContent")],
      kinds,
    );
    expect(rows.map((r) => r.status)).toEqual(["ready", "ready", "ready"]);
  });
  it("never mistakes PDF/video binary fallback for a visual renderer", () => {
    expect(
      displayFileRows(
        [tab("/p/a.PDF", "binary"), tab("/p/a.mp4", "binary"), tab("/p/a.webm", "pluginEditor")],
        kinds,
      ).map((r) => r.status),
    ).toEqual(["pdf-unavailable", "video-unavailable", "video-unavailable"]);
  });
  it("routes interactive HTML to Browser and skips remote/synthetic/relative targets", () => {
    expect(
      displayFileRows(
        [
          tab("/p/a.html", "file"),
          tab("https://x/a.png"),
          tab("data:image/png;base64,AA"),
          tab("relative.png"),
          tab("/p/b\u0000.png"),
        ],
        kinds,
      ).map((r) => r.status),
    ).toEqual(["browser"]);
  });
  it("requires an installed viewer kind and never turns source text into an image", () => {
    expect(displayFileRows([tab("/p/a.png")], new Set())[0]?.status).toBe("unavailable");
    expect(displayFileRows([tab("/p/a.svg", "file")], kinds)[0]?.status).toBe("unavailable");
    expect(displayFileRows([tab("/p/a.drawio", "file")], kinds)[0]?.status).toBe("unavailable");
  });
  it("deduplicates tabs, filters code and caps only preview candidates", () => {
    const rows = displayFileRows(
      [
        ...Array.from({ length: 60 }, (_, i) => tab("/p/" + i + ".ts", "file")),
        tab("/p/a.png"),
        tab("/p/a.png"),
        ...Array.from({ length: 60 }, (_, i) => tab("/p/" + i + ".png")),
      ],
      kinds,
    );
    expect(rows).toHaveLength(40);
    expect(rows[0]?.path).toBe("/p/a.png");
  });
  it("supports local Windows inputs", () => {
    expect(displayFileRows([tab("C:\\p\\image.png"), tab("\\\\host\\share\\a.png")], kinds)).toHaveLength(2);
  });
});
