import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Icon, registerExternalIcons } from "@/ui/icons";
import atelierIcon from "../../../../plugins/company/coldwave-atelier/icon.svg?raw";
import briefIcon from "../../../../plugins/company/coldwave-brief/icon-theme.svg?raw";

function inherited(element: Element | null, name: string): string | null {
  for (let current = element; current; current = current.parentElement) {
    const value = current.getAttribute(name);
    if (value !== null) return value;
  }
  return null;
}

describe("company sidebar SVGs through the production view-icon route", () => {
  it.each([
    { name: "atelier", svg: atelierIcon, paint: "fill", viewBox: "0 0 64 64" },
    { name: "brief", svg: briefIcon, paint: "stroke", viewBox: "0 0 24 24" },
  ])("keeps $name visible and theme-aware when the host replaces the outer SVG", ({ name, svg, paint, viewBox }) => {
    const icon = `ext:company-view-test/${name}`;
    const unregister = registerExternalIcons([[icon, svg]]);
    const mounted = render(<Icon name={icon} size={20} />);
    try {
      const root = mounted.container.querySelector("svg");
      const shape = root?.querySelector("path") ?? null;
      expect(root?.getAttribute("viewBox")).toBe(viewBox);
      expect(shape?.getAttribute("d")).toBeTruthy();
      expect(inherited(shape, paint)).toBe("currentColor");
      if (paint === "stroke") {
        expect(inherited(shape, "fill")).toBe("none");
        expect(Number(inherited(shape, "stroke-width"))).toBeGreaterThan(0);
      }
    } finally {
      mounted.unmount();
      unregister();
    }
  });
});
