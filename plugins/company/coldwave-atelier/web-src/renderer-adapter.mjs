import { compactPreviewSvg } from "./preview-svg.mjs";
import {
  convertToExcalidrawElements,
  restoreElements,
  exportToSvg,
  exportToBlob,
  FONT_FAMILY,
} from "@excalidraw/excalidraw";
import { createDocument, parseDocument, validateDocument, serializeDocument, DocumentError, LIMITS } from "./core.mjs";

import { normalizeScene, sceneFromRenderer } from "./scene-normalization.mjs";
export { normalizeScene, sceneFromRenderer };

export function sceneToRenderer(scene) {
  const normalized = normalizeScene(scene);
  return {
    elements: restoreElements(normalized.elements, null, { repairBindings: true }),
    files: Object.fromEntries(normalized.assets.map((asset) => [asset.id, asset])),
    appState: { viewBackgroundColor: "#ffffff", gridSize: 20, gridModeEnabled: false, ...normalized.settings },
  };
}
export function createElement(shape) {
  const styled = { roughness: 0, ...(shape.type === "text" ? { fontFamily: FONT_FAMILY.Nunito } : {}), ...shape };
  return JSON.parse(JSON.stringify(convertToExcalidrawElements([styled], { regenerateIds: false })[0]));
}
export function importDocument(text, documentId = crypto.randomUUID()) {
  if (new TextEncoder().encode(text).length > LIMITS.bytes)
    throw new DocumentError("limit", "Drawing exceeds the document size limit");
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DocumentError("malformed", "Malformed drawing JSON");
  }
  if (value.format === "atelier") {
    const parsed = parseDocument(text);
    return validateDocument({ ...parsed, scene: normalizeScene(parsed.scene) });
  }
  if (value.type !== "excalidraw" || value.version !== 2 || !Array.isArray(value.elements))
    throw new DocumentError("unsupported-schema", "Unsupported drawing format");
  const initial = createDocument(documentId);
  const data = normalizeScene({
    elements: value.elements,
    assets: Object.values(value.files ?? {}),
    settings: {
      ...(value.appState?.viewBackgroundColor ? { viewBackgroundColor: value.appState.viewBackgroundColor } : {}),
      ...(value.appState?.gridSize !== undefined ? { gridSize: value.appState.gridSize } : {}),
      ...(value.appState?.gridModeEnabled !== undefined ? { gridModeEnabled: value.appState.gridModeEnabled } : {}),
    },
  });
  return validateDocument({
    ...initial,
    scene: data,
    provenance: [
      {
        kind: "import",
        format: "excalidraw",
        version: 2,
        source: typeof value.source === "string" ? value.source.slice(0, 1000) : null,
      },
    ],
  });
}
export async function exportScene(
  scene,
  format,
  documentId = crypto.randomUUID(),
  appState = {},
  metadata = {},
  control = {},
) {
  if (control.signal?.aborted) throw new DocumentError("cancelled", "The request was cancelled");
  control.check?.();
  const normalized = normalizeScene(scene);
  const files = Object.fromEntries(normalized.assets.map((asset) => [asset.id, asset]));
  const state = {
    ...appState,
    ...normalized.settings,
    exportWithDarkMode: false,
    exportEmbedScene: false,
    exportBackground: true,
  };
  if (format === "atelier")
    return {
      mimeType: "application/json",
      encoding: "utf8",
      data: serializeDocument({ ...createDocument(documentId), ...metadata, documentId, scene: normalized }),
    };
  if (format === "excalidraw")
    return {
      mimeType: "application/json",
      encoding: "utf8",
      data: JSON.stringify({
        type: "excalidraw",
        version: 2,
        source: "Atelier",
        elements: normalized.elements,
        appState: { viewBackgroundColor: "#ffffff", gridSize: 20, ...normalized.settings },
        files,
      }),
    };
  if (format === "svg") {
    const svg = await exportToSvg({
      elements: normalized.elements,
      appState: state,
      files,
      exportPadding: 20,
      atelierExport: control,
    });
    if (control.signal?.aborted) throw new DocumentError("cancelled", "The request was cancelled");
    control.check?.();
    if (control.compactPreview) await compactPreviewSvg(svg, control);
    return { mimeType: "image/svg+xml", encoding: "utf8", data: svg.outerHTML };
  }
  if (format === "png") {
    const blob = await exportToBlob({
      elements: normalized.elements,
      appState: state,
      files,
      mimeType: "image/png",
      exportPadding: 20,
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { mimeType: "image/png", encoding: "base64", data: btoa(binary) };
  }
  throw new DocumentError("invalid", "Unsupported export format");
}

export function prepareScene(scene) {
  return normalizeScene({
    ...scene,
    elements: restoreElements(scene.elements, null, { repairBindings: true, refreshDimensions: true }),
  });
}
