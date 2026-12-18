import { DocumentError, LIMITS, validateDocument } from "./core.mjs";

const TYPES = new Set(["rectangle", "ellipse", "diamond", "line", "arrow", "text", "freedraw", "frame"]);
const COLOR = /^(#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|transparent)$/i;
const id = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 256 &&
  ![...value].some((char) => char.codePointAt(0) < 32 || char.codePointAt(0) === 127);
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const number = (value, min = -1_000_000, max = 1_000_000) => Number.isFinite(value) && value >= min && value <= max;
const requireValue = (condition, code = "invalid-library") => {
  if (!condition) throw new DocumentError(code, "Invalid or unsupported local library data");
};
const point = (value) => Array.isArray(value) && value.length === 2 && value.every((n) => number(n));

function validateElement(element, elements) {
  requireValue(TYPES.has(element.type), "unsupported-element");
  requireValue(id(element.id) && (element.isDeleted === undefined || element.isDeleted === false));
  for (const key of ["seed", "version", "versionNonce", "updated"]) {
    if (element[key] !== undefined) requireValue(Number.isSafeInteger(element[key]) && element[key] >= 0);
  }
  for (const key of ["locked", "simulatePressure", "elbowed", "autoResize"]) {
    if (element[key] !== undefined) requireValue(typeof element[key] === "boolean");
  }
  if (element.index != null) requireValue(typeof element.index === "string" && element.index.length <= 256);
  for (const key of ["startArrowhead", "endArrowhead"]) {
    if (element[key] != null)
      requireValue(
        [
          "arrow",
          "bar",
          "dot",
          "circle",
          "circle_outline",
          "triangle",
          "triangle_outline",
          "diamond",
          "diamond_outline",
          "crowfoot_one",
          "crowfoot_many",
          "crowfoot_one_or_many",
        ].includes(element[key]),
      );
  }
  for (const key of ["x", "y", "width", "height"]) {
    requireValue(number(element[key], ["width", "height"].includes(key) ? 0 : -1_000_000));
  }
  for (const key of ["angle", "strokeWidth", "roughness", "opacity", "fontSize", "lineHeight"]) {
    if (element[key] === undefined) continue;
    const min = ["fontSize", "lineHeight"].includes(key) ? Number.EPSILON : key === "angle" ? -1_000_000 : 0;
    const max = key === "opacity" ? 100 : key === "angle" ? 1_000_000 : 1000;
    requireValue(number(element[key], min, max));
  }
  for (const key of ["strokeColor", "backgroundColor"]) {
    if (element[key] !== undefined) requireValue(typeof element[key] === "string" && COLOR.test(element[key]));
  }
  for (const [key, values] of Object.entries({
    fillStyle: ["hachure", "cross-hatch", "solid", "zigzag"],
    strokeStyle: ["solid", "dashed", "dotted"],
    textAlign: ["left", "center", "right"],
    verticalAlign: ["top", "middle", "bottom"],
    fontFamily: [1, 2, 3, 5, 6, 7, 8],
  })) {
    if (element[key] !== undefined) requireValue(values.includes(element[key]));
  }
  if (element.type === "text") requireValue(typeof element.text === "string" && element.text.length <= 20_000);
  if (element.originalText !== undefined)
    requireValue(typeof element.originalText === "string" && element.originalText.length <= 20_000);
  if (element.link != null) requireValue(typeof element.link === "string" && /^https?:\/\//i.test(element.link));
  requireValue(element.fileId == null && element.src == null && element.srcdoc == null && element.url == null);
  if (element.roundness != null) {
    requireValue(record(element.roundness) && [1, 2, 3].includes(element.roundness.type));
    if (element.roundness.value !== undefined) requireValue(number(element.roundness.value, 0));
  }
  if (["line", "arrow", "freedraw"].includes(element.type)) {
    requireValue(
      Array.isArray(element.points) && element.points.length > 0 && element.points.length <= LIMITS.elements,
    );
    requireValue(element.points.every(point));
  }
  if (element.lastCommittedPoint != null) requireValue(point(element.lastCommittedPoint));
  if (element.pressures !== undefined) {
    requireValue(Array.isArray(element.pressures) && element.pressures.length <= LIMITS.elements);
    requireValue(element.pressures.every((n) => number(n, 0, 1)));
  }
  if (element.groupIds !== undefined)
    requireValue(Array.isArray(element.groupIds) && element.groupIds.length <= 1000 && element.groupIds.every(id));
  const reference = (value) => {
    requireValue(id(value) && value !== element.id && elements.has(value));
    return elements.get(value);
  };
  if (element.containerId != null) {
    requireValue(element.type === "text");
    requireValue(["rectangle", "ellipse", "diamond", "arrow"].includes(reference(element.containerId).type));
  }
  if (element.frameId != null) requireValue(element.type !== "frame" && reference(element.frameId).type === "frame");
  if (element.boundElements != null) {
    requireValue(Array.isArray(element.boundElements) && element.boundElements.length <= LIMITS.elements);
    for (const binding of element.boundElements) {
      requireValue(record(binding) && ["arrow", "text"].includes(binding.type));
      requireValue(reference(binding.id).type === binding.type);
    }
  }
  for (const key of ["startBinding", "endBinding"]) {
    const binding = element[key];
    if (binding == null) continue;
    requireValue(record(binding));
    requireValue(["line", "arrow"].includes(element.type));
    requireValue(["rectangle", "ellipse", "diamond", "text", "frame"].includes(reference(binding.elementId).type));
    requireValue(number(binding.focus, -1, 1) && number(binding.gap, 0));
    if (binding.fixedPoint !== undefined)
      requireValue(point(binding.fixedPoint) && binding.fixedPoint.every((n) => number(n, 0, 1)));
  }
  if (element.fixedSegments != null) {
    requireValue(Array.isArray(element.fixedSegments) && element.fixedSegments.length <= LIMITS.elements);
    for (const segment of element.fixedSegments) {
      requireValue(record(segment) && point(segment.start) && point(segment.end));
      requireValue(
        Number.isSafeInteger(segment.index) && segment.index >= 0 && segment.index < (element.points?.length ?? 0),
      );
    }
  }
}

/** Parse local v2 vectors; the renderer must normalize each item before updateLibrary. */
function parse(text, allowEmpty) {
  requireValue(typeof text === "string");
  requireValue(new TextEncoder().encode(text).length <= LIMITS.bytes, "limit");
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DocumentError("malformed", "Malformed local library JSON");
  }
  requireValue(record(value) && value.type === "excalidrawlib" && value.version === 2, "unsupported-schema");
  requireValue(
    Array.isArray(value.libraryItems) &&
      (allowEmpty || value.libraryItems.length > 0) &&
      value.libraryItems.length <= 1000,
    "limit",
  );
  requireValue(
    value.files == null || (record(value.files) && Object.keys(value.files).length === 0),
    "unsupported-element",
  );
  let total = 0;
  const itemIds = new Set();
  return value.libraryItems.map((item) => {
    requireValue(record(item) && id(item.id) && !itemIds.has(item.id));
    itemIds.add(item.id);
    requireValue(["published", "unpublished"].includes(item.status));
    requireValue(Number.isSafeInteger(item.created) && item.created >= 0);
    if (item.name !== undefined) requireValue(typeof item.name === "string" && item.name.length <= 256);
    requireValue(Array.isArray(item.elements) && item.elements.length > 0);
    total += item.elements.length;
    requireValue(total <= LIMITS.elements, "limit");
    const elements = validateDocument({
      format: "atelier",
      schemaVersion: 1,
      documentId: item.id,
      revision: 0,
      scene: { elements: item.elements, assets: [] },
      provenance: [],
    }).scene.elements;
    const byId = new Map(elements.map((element) => [element.id, element]));
    for (const element of elements) validateElement(element, byId);
    return {
      id: item.id,
      status: item.status,
      created: item.created,
      ...(item.name === undefined ? {} : { name: item.name }),
      elements,
    };
  });
}

export function parseLibrary(text) {
  return parse(text, false);
}

export function validateStoredLibraryItems(libraryItems) {
  return parse(JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems }), true);
}
