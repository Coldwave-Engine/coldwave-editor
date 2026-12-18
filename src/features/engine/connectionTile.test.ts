import { describe, expect, it } from "vitest";
import { initial } from "./connectionTile";
import { MARKS, markKey } from "./providerMarks";

describe("a connection's mark", () => {
  it("is the service's or tool's own, found by its id without its sort, else by its name", () => {
    expect(markKey("service:fal", "fal")).toBe("fal");
    expect(markKey("service:OpenRouter", "OpenRouter")).toBe("openrouter");
    expect(markKey("blender", "Blender")).toBe("blender");
    expect(markKey("mcp:pose-sheets", "pose-sheets") in MARKS).toBe(false);
    for (const mark of Object.values(MARKS)) expect(mark.paths.length).toBeGreaterThan(0);
  });

  it("falls back to the name's first letter or figure, upper case", () => {
    expect(initial("pose-sheets")).toBe("P");
    expect(initial("  .meshy")).toBe("M");
    expect(initial("3d-tools")).toBe("3");
    expect(initial("—")).toBe("?");
  });
});
