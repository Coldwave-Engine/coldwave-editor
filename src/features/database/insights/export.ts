import { tx } from "@/platform/i18n";
import { insightCsv, drillRows } from "./model";
import type { InsightTarget } from "./controller";
export interface InsightArtifact {
  filename: string;
  mimeType: string;
  base64: string;
  rows: number;
  page: number;
}
const base64 = (bytes: Uint8Array) => {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
};
const text64 = (text: string) => base64(new TextEncoder().encode(text));
export function svgImage(element: SVGSVGElement, title: string, caption: string): string {
  const copy = element.cloneNode(true) as SVGSVGElement;
  const originals = [element, ...element.querySelectorAll("*")],
    clones = [copy, ...copy.querySelectorAll("*")];
  for (let i = 0; i < originals.length; i++) {
    const style = getComputedStyle(originals[i]!);
    const node = clones[i]!;
    for (const name of [
      "fill",
      "stroke",
      "stroke-width",
      "stroke-dasharray",
      "font-family",
      "font-size",
      "font-weight",
      "opacity",
      "fill-opacity",
    ])
      node.setAttribute(name, style.getPropertyValue(name));
    node.removeAttribute("class");
    node.removeAttribute("tabindex");
    node.removeAttribute("role");
  }
  const w = Number(element.getAttribute("width")),
    h = Number(element.getAttribute("height"));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1 || w > 8192 || h > 8192)
    throw new Error(tx("Chart is not ready to export"));
  const ns = "http://www.w3.org/2000/svg";
  const output = document.createElementNS(ns, "svg");
  output.setAttribute("xmlns", ns);
  output.setAttribute("width", String(w));
  output.setAttribute("height", String(h + 96));
  output.setAttribute("viewBox", `0 0 ${w} ${h + 96}`);
  const background = document.createElementNS(ns, "rect");
  background.setAttribute("width", "100%");
  background.setAttribute("height", "100%");
  background.setAttribute(
    "fill",
    getComputedStyle(element.parentElement!).getPropertyValue("--bg-elev").trim() || "transparent",
  );
  output.append(background);
  const label = (text: string, y: number, size: number) => {
    const node = document.createElementNS(ns, "text");
    node.setAttribute("x", "20");
    node.setAttribute("y", String(y));
    node.setAttribute("fill", getComputedStyle(element.parentElement!).color);
    node.setAttribute("font-family", "sans-serif");
    node.setAttribute("font-size", String(size));
    node.textContent = text;
    output.append(node);
  };
  label(title, 30, 20);
  copy.setAttribute("y", "48");
  output.append(copy);
  label(caption, h + 78, 12);
  return new XMLSerializer().serializeToString(output);
}
export async function insightArtifact(target: InsightTarget, format: "csv" | "svg" | "png"): Promise<InsightArtifact> {
  const name = (target.config.title || "insight").replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 80) || "insight";
  const scope = { rows: drillRows(target.data, target.selection).length, page: target.data.coverage.pageIndex + 1 };
  if (format === "csv") {
    const text = insightCsv(target.data, target.selection);
    return { filename: name + ".csv", mimeType: "text/csv;charset=utf-8", base64: text64(text), ...scope };
  }
  scope.rows = target.data.rows.length;
  const element = target.render?.();
  if (!element) throw new Error(tx("Open a bar or line chart before exporting an image"));
  const caption = `${tx("Current page")} ${scope.page} · ${target.data.rows.length} ${tx("rows")} · ${tx("Current page only")}`;
  const svg = svgImage(element, target.config.title || tx("Query insight"), caption);
  if (format === "svg") return { filename: name + ".svg", mimeType: "image/svg+xml", base64: text64(svg), ...scope };
  const image = new Image();
  image.src = "data:image/svg+xml;base64," + text64(svg);
  await image.decode();
  const scale = Math.min(2, 4096 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(image.width * scale);
  canvas.height = Math.ceil(image.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error(tx("Image export is unavailable"));
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return {
    filename: name + ".png",
    mimeType: "image/png",
    base64: canvas.toDataURL("image/png").split(",")[1]!,
    ...scope,
  };
}
