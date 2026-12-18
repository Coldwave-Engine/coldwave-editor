import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Icon, iconMarkup, registerExternalIcons } from "./icons";

describe("external SVG root presentation", () => {
  it("retains theme-token tinting for monochrome assets with SVG's default fill", () => {
    const name = "ext:root-mono-test";
    const source = (fill: string) => `<svg viewBox="0 0 16 16"><path fill="${fill}" d="M0 0h16v16z"/></svg>`;
    const unregister = registerExternalIcons([
      [name, source("#6C707E")],
      [`${name}_dark`, source("#CED0D6")],
    ]);
    const rendered = render(<Icon name={name} />);
    try {
      expect(rendered.container.querySelector("path")?.getAttribute("fill")).toBe("currentColor");
      expect(rendered.container.querySelector("path")?.closest("g")?.getAttribute("fill")).toBe("black");
    } finally {
      rendered.unmount();
      unregister();
    }
  });

  it.each(["light", "dark"])("preserves inherited paint in React and markup in the %s theme", (theme) => {
    const previous = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = theme;
    const name = "ext:root-paint-test";
    const source =
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="var(--accent)" stroke="currentColor" stroke-width="2"><path d="M8 8h48v48H8z"/></svg>';
    const unregister = registerExternalIcons([[name, source]]);
    const rendered = render(<Icon name={name} size={20} />);
    try {
      const markup = document.createElement("div");
      markup.innerHTML = iconMarkup(name, 20)!;
      for (const container of [rendered.container, markup]) {
        const svg = container.querySelector("svg")!;
        expect(svg.getAttribute("width")).toBe("20");
        expect(svg.getAttribute("viewBox")).toBe("0 0 64 64");
        const paint = svg.querySelector("path")?.closest("g");
        expect(paint?.getAttribute("fill")).toBe("var(--accent)");
        expect(paint?.getAttribute("stroke")).toBe("currentColor");
        expect(paint?.getAttribute("stroke-width")).toBe("2");
        expect(paint?.hasAttribute("width")).toBe(false);
      }
    } finally {
      rendered.unmount();
      unregister();
      if (previous === undefined) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = previous;
    }
  });

  it("keeps root gradient references local to each rendered theme variant", () => {
    const name = "ext:root-gradient-test";
    const source = (offset: number) =>
      `<svg viewBox="0 0 16 16" fill="url(#paint)"><defs><linearGradient id="paint"><stop offset="${offset}" stop-color="currentColor"/></linearGradient></defs><path d="M0 0h16v16z"/></svg>`;
    const unregister = registerExternalIcons([
      [name, source(0)],
      [`${name}_dark`, source(1)],
    ]);
    const rendered = render(
      <>
        <Icon name={name} />
        <Icon name={name} />
      </>,
    );
    try {
      const ids = [...rendered.container.querySelectorAll("[id]")].map((element) => element.id);
      expect(ids).toHaveLength(4);
      expect(new Set(ids).size).toBe(4);
      const paints = [...rendered.container.querySelectorAll('g[fill^="url(#"]')];
      expect(paints).toHaveLength(4);
      for (const paint of paints) {
        const id = paint.getAttribute("fill")!.slice(5, -1);
        expect([...paint.querySelectorAll("[id]")].map((element) => element.id)).toContain(id);
      }
    } finally {
      rendered.unmount();
      unregister();
    }
  });
});
