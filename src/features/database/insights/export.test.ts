import { describe, it, expect } from "vitest";
import { InsightController } from "./controller";
import { insightArtifact } from "./export";
describe("image export scope", () => {
  it("exports the displayed full chart while CSV exports the selected exact records", async () => {
    const c = new InsightController();
    const id = c.register(
      {
        columns: [
          { name: "region", type: "STRING" },
          { name: "amount", type: "INT64" },
        ],
        rows: [
          ["North", "9007199254740993"],
          ["South", "7"],
        ],
        coverage: { pageIndex: 2, loadedRows: 2 },
        query: { sourceId: "s", driver: "postgres", sql: "select 1" },
      },
      () => {},
    );
    c.update(id, 1, { title: "Revenue <script> & growth" });
    c.drill(id, 2, { column: 0, value: "North" });
    const parent = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "600");
    svg.setAttribute("height", "300");
    parent.append(svg);
    document.body.append(parent);
    c.renderer(id, () => svg);
    const image = await insightArtifact(c.get(id), "svg");
    expect(image.rows).toBe(2);
    expect(image.page).toBe(3);
    const xml = atob(image.base64);
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).not.toContain("<script>");
    const csv = await insightArtifact(c.get(id), "csv");
    expect(csv.rows).toBe(1);
    expect(atob(csv.base64)).toContain("9007199254740993");
    parent.remove();
  });
});
