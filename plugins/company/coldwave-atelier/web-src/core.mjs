/** Atelier version 1 format. Renderer and IDE state do not belong in this module. */
export const LIMITS = Object.freeze({
  bytes: 3 * 1024 * 1024,
  elements: 10_000,
  assets: 1_000,
  depth: 40,
  nodes: 200_000,
});

export class DocumentError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DocumentError";
    this.code = code;
  }
}

function requireValue(condition, code, message) {
  if (!condition) throw new DocumentError(code, message);
}

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = (value) => typeof value === "string" && value.length > 0 && value.length <= 256;

function boundedJson(value) {
  let nodes = 0;
  const ancestors = new Set();
  const visit = (item, depth) => {
    requireValue(++nodes <= LIMITS.nodes && depth <= LIMITS.depth, "limit", "Document nesting or node limit exceeded");
    if (item === null || typeof item === "boolean" || typeof item === "string") return item;
    if (typeof item === "number") {
      requireValue(Number.isFinite(item), "invalid", "Numbers must be finite");
      return item;
    }
    requireValue(
      typeof item === "object" && !ancestors.has(item),
      "invalid",
      "Document must contain acyclic JSON data",
    );
    requireValue(
      Array.isArray(item) || Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null,
      "invalid",
      "Document must contain plain JSON objects",
    );
    ancestors.add(item);
    const result = Array.isArray(item)
      ? item.map((child) => visit(child, depth + 1))
      : Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, visit(item[key], depth + 1)]),
        );
    ancestors.delete(item);
    return result;
  };
  const result = visit(value, 0);
  requireValue(
    new TextEncoder().encode(JSON.stringify(result)).length <= LIMITS.bytes,
    "limit",
    "Document byte limit exceeded",
  );
  return result;
}

function entries(value, name, limit) {
  requireValue(Array.isArray(value) && value.length <= limit, "invalid", `${name} must be a bounded array`);
  const ids = new Set();
  for (const entry of value) {
    requireValue(record(entry) && validId(entry.id), "invalid", `${name} entries require a stable id`);
    requireValue(!ids.has(entry.id), "duplicate-id", `${name} contains duplicate ids`);
    ids.add(entry.id);
  }
  return value;
}

export function validateDocument(value) {
  requireValue(record(value) && value.format === "atelier", "invalid", "Not an Atelier document");
  requireValue(value.schemaVersion === 1, "unsupported-schema", "Unsupported Atelier schema version");
  requireValue(validId(value.documentId), "invalid", "A stable document id is required");
  requireValue(Number.isSafeInteger(value.revision) && value.revision >= 0, "invalid", "Invalid revision");
  requireValue(record(value.scene), "invalid", "A scene is required");
  requireValue(Array.isArray(value.provenance), "invalid", "Provenance must be an array");
  const settings = value.scene.settings === undefined ? {} : validateSettings(value.scene.settings);
  return boundedJson({
    format: value.format,
    schemaVersion: 1,
    documentId: value.documentId,
    revision: value.revision,
    scene: {
      elements: entries(value.scene.elements, "elements", LIMITS.elements),
      assets: entries(value.scene.assets, "assets", LIMITS.assets),
      ...(Object.keys(settings).length ? { settings } : {}),
    },
    provenance: value.provenance,
  });
}

export function createDocument(documentId) {
  return validateDocument({
    format: "atelier",
    schemaVersion: 1,
    documentId,
    revision: 0,
    scene: { elements: [], assets: [] },
    provenance: [],
  });
}

export function parseDocument(text) {
  requireValue(typeof text === "string", "invalid", "Document text must be a string");
  requireValue(new TextEncoder().encode(text).length <= LIMITS.bytes, "limit", "Document byte limit exceeded");
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DocumentError("malformed", "Malformed Atelier JSON");
  }
  return validateDocument(value);
}

export function serializeDocument(document) {
  return JSON.stringify(validateDocument(document));
}

/** One renderer-independent scene transaction; the IDE owns undo and file saving. */
export function replaceScene(document, baseRevision, scene) {
  const current = validateDocument(document);
  requireValue(current.revision === baseRevision, "stale", "The document revision changed");
  const next = validateDocument({ ...current, scene });
  if (JSON.stringify(current.scene) === JSON.stringify(next.scene)) return current;
  requireValue(current.revision < Number.MAX_SAFE_INTEGER, "limit", "Revision limit exceeded");
  next.revision++;
  return next;
}

function validateSettings(value) {
  requireValue(record(value), "invalid", "Scene settings must be an object");
  const result = {};
  if (value.gridModeEnabled !== undefined) {
    requireValue(typeof value.gridModeEnabled === "boolean", "invalid", "Invalid grid visibility");
    if (value.gridModeEnabled) result.gridModeEnabled = true;
  }
  if (value.viewBackgroundColor !== undefined) {
    requireValue(
      typeof value.viewBackgroundColor === "string" &&
        /^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent)$/.test(
          value.viewBackgroundColor,
        ),
      "invalid",
      "Invalid canvas background",
    );
    if (value.viewBackgroundColor !== "#ffffff") result.viewBackgroundColor = value.viewBackgroundColor;
  }
  if (value.gridSize !== undefined) {
    requireValue(
      value.gridSize === null || (Number.isFinite(value.gridSize) && value.gridSize >= 1 && value.gridSize <= 1000),
      "invalid",
      "Invalid grid size",
    );
    if (value.gridSize !== 20 && value.gridSize !== null) result.gridSize = value.gridSize;
  }
  return result;
}
