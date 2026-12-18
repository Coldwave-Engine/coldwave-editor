import { afterEach, expect, it } from "vitest";
import { crewThemeTokens } from "./theme";

const root = document.createElement("div");
afterEach(() => {
  root.removeAttribute("style");
  root.remove();
});
it("exports concrete IDE colors and typography without unrelated presentation", () => {
  document.body.append(root);
  root.style.setProperty("--bg-island", "#191919");
  root.style.setProperty("--fg", "#d1d3d9");
  root.style.setProperty("--font-ui", "Inter, system-ui");
  root.style.setProperty("--fs-ui", "14px");
  root.style.setProperty("--accent", "#f2364b");
  expect(crewThemeTokens(root)).toEqual({
    bg: "rgb(25, 25, 25)",
    fg: "rgb(209, 211, 217)",
    font: "Inter, system-ui",
    "font-size": "14px",
  });
});
it("omits invalid declaration payloads", () => {
  document.body.append(root);
  root.style.setProperty("--font-ui", "url(https://example.test)");
  root.style.setProperty("--fs-ui", "x".repeat(401));
  expect(crewThemeTokens(root)).toEqual({});
});
it("exports live IDE control metrics including compact mode", () => {
  document.body.append(root);
  root.style.setProperty("--h-button", "24px");
  root.style.setProperty("--h-control", "22px");
  root.style.setProperty("--h-field", "24px");
  root.style.setProperty("--h-row", "20px");
  root.style.setProperty("--radius-control", "6px");
  root.style.setProperty("--radius-row", "4px");
  root.style.setProperty("--fs-small", "12px");
  root.style.setProperty("--fs-tiny", "11px");
  root.style.setProperty("--space-2", "8px");
  root.style.setProperty("--space-3", "12px");
  root.style.setProperty("--space-4", "16px");
  expect(crewThemeTokens(root)).toMatchObject({
    "button-height": "24px",
    "control-height": "22px",
    "field-height": "24px",
    "row-height": "20px",
    "radius-control": "6px",
    "radius-row": "4px",
    "font-size-small": "12px",
    "font-size-tiny": "11px",
    "space-2": "8px",
    "space-3": "12px",
    "space-4": "16px",
  });
  root.style.setProperty("--h-button", "28px");
  expect(crewThemeTokens(root)["button-height"]).toBe("28px");
});
