import { DocumentError } from "./core.mjs";

const ELEMENT_TYPES = new Set([
  "rectangle",
  "ellipse",
  "diamond",
  "line",
  "arrow",
  "text",
  "freedraw",
  "image",
  "frame",
]);
const FILE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]);
function normalizeSceneValue(scene, copy) {
  const elements = scene.elements
    .filter((element) => !element.isDeleted)
    .map((element) => {
      if (!ELEMENT_TYPES.has(element.type))
        throw new DocumentError("unsupported-element", "Embedded external content is not supported");
      const value = copy ? structuredClone(element) : element;
      if (!value.boundElements?.length) value.boundElements = null;
      if (value.fontFamily === 2) value.fontFamily = 6;
      if (value.link && !/^https?:\/\//i.test(value.link))
        throw new DocumentError("invalid-link", "Unsupported element link");
      return value;
    });
  const referenced = new Set(elements.filter((element) => element.type === "image").map((element) => element.fileId));
  const assets = scene.assets
    .filter((asset) => referenced.has(asset.id))
    .map((asset) => {
      if (
        !FILE_TYPES.has(asset.mimeType) ||
        typeof asset.dataURL !== "string" ||
        !asset.dataURL.startsWith(`data:${asset.mimeType};base64,`)
      )
        throw new DocumentError("invalid-asset", "Only embedded image files are supported");
      return copy ? structuredClone(asset) : asset;
    });
  if ([...referenced].some((assetId) => !assets.some((asset) => asset.id === assetId)))
    throw new DocumentError("missing-asset", "An image asset is missing");
  return {
    elements,
    assets,
    ...(scene.settings ? { settings: copy ? structuredClone(scene.settings) : scene.settings } : {}),
  };
}

export function normalizeScene(scene) {
  return normalizeSceneValue(scene, true);
}

export function sceneFromRenderer(elements, appState, files) {
  const settings = {};
  if (appState.gridModeEnabled === true) settings.gridModeEnabled = true;
  if (appState.viewBackgroundColor !== "#ffffff") settings.viewBackgroundColor = appState.viewBackgroundColor;
  if (appState.gridSize !== 20 && appState.gridSize != null) settings.gridSize = appState.gridSize;
  const scene = JSON.parse(
    JSON.stringify({ elements, assets: Object.values(files), ...(Object.keys(settings).length ? { settings } : {}) }),
  );
  return normalizeSceneValue(scene, false);
}
