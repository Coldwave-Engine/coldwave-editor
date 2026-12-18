import { tx } from "@/platform/i18n";
import type { BrowserBounds } from "./types";

export interface BrowserViewport {
  enabled: boolean;
  width: number;
  height: number;
}

export const DEFAULT_VIEWPORT: BrowserViewport = { enabled: false, width: 390, height: 844 };

export function viewportDimension(value: string, previous: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 160 && parsed <= 4096 ? parsed : previous;
}

export function surfaceBounds(
  rect: Pick<DOMRect, "x" | "y" | "width" | "height">,
  viewport: BrowserViewport,
  visible: boolean,
): BrowserBounds {
  const width = Math.max(1, Math.floor(viewport.enabled ? Math.min(rect.width, viewport.width) : rect.width));
  const height = Math.max(1, Math.floor(viewport.enabled ? Math.min(rect.height, viewport.height) : rect.height));
  return {
    x: Math.max(0, Math.floor(rect.x + (rect.width - width) / 2)),
    y: Math.max(0, Math.floor(rect.y)),
    width,
    height,
    visible: visible && rect.width > 0 && rect.height > 0,
  };
}

export function sameBounds(a: BrowserBounds | undefined, b: BrowserBounds): boolean {
  return !!a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.visible === b.visible;
}

export function previewUrl(value: string): string {
  const input = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(input.includes("://") ? input : `http://${input}`);
  } catch {
    throw new Error(tx("Enter a valid localhost HTTP or HTTPS URL."));
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
    throw new Error(tx("Enter a valid localhost HTTP or HTTPS URL."));
  if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname.toLowerCase()))
    throw new Error(tx("Browser Preview accepts localhost URLs only."));
  return parsed.href;
}
