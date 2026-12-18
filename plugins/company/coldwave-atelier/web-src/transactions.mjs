import { sameJson } from "./json-equal.mjs";
import { DocumentError, validateDocument } from "./core.mjs";

export const canonical = (value) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
export const same = (a, b) => canonical(a) === canonical(b);
const fail = (code, message) => {
  throw new DocumentError(code, message);
};

/** Renderer gestures and typed tools both produce these same normalized operations. */
export function diffScenes(before, after) {
  const old = new Map(before.elements.map((element) => [element.id, element]));
  const current = new Map(after.elements.map((element) => [element.id, element]));
  const operations = [];
  for (const id of old.keys()) if (!current.has(id)) operations.push({ op: "remove", id });
  for (const element of after.elements)
    if (!same(old.get(element.id), element)) operations.push({ op: "put", element });
  if (
    !same(
      before.elements.map((element) => element.id),
      after.elements.map((element) => element.id),
    )
  )
    operations.push({ op: "order", ids: after.elements.map((element) => element.id) });
  if (!same(before.assets, after.assets)) operations.push({ op: "assets", assets: after.assets });
  if (!same(before.settings, after.settings)) operations.push({ op: "settings", settings: after.settings ?? {} });
  return operations;
}

/** Atomic pure reducer. History, generation and durability belong to the IDE adapter. */
export function reduceTransaction(document, operations) {
  const before = validateDocument(document);
  if (!Array.isArray(operations) || operations.length > 30_000)
    fail("invalid-operations", "Invalid transaction operations");
  const elements = new Map(before.scene.elements.map((element) => [element.id, structuredClone(element)]));
  let order = before.scene.elements.map((element) => element.id);
  let assets = before.scene.assets;
  let settings = before.scene.settings;
  let provenance = before.provenance;
  for (const operation of operations) {
    if (!operation || typeof operation !== "object") fail("invalid-operations", "Invalid transaction operation");
    switch (operation.op) {
      case "put": {
        const element = operation.element;
        if (!element || typeof element.id !== "string") fail("invalid-operations", "An element id is required");
        if (!elements.has(element.id)) order.push(element.id);
        elements.set(element.id, structuredClone(element));
        break;
      }
      case "remove":
        if (!elements.delete(operation.id)) fail("missing-element", "The element no longer exists");
        order = order.filter((id) => id !== operation.id);
        break;
      case "order":
        if (
          !Array.isArray(operation.ids) ||
          operation.ids.length !== elements.size ||
          new Set(operation.ids).size !== elements.size ||
          operation.ids.some((id) => !elements.has(id))
        )
          fail("invalid-order", "Order must contain every element exactly once");
        order = [...operation.ids];
        break;
      case "assets":
        assets = structuredClone(operation.assets);
        break;
      case "settings":
        settings = structuredClone(operation.settings);
        break;
      case "provenance":
        provenance = structuredClone(operation.provenance);
        break;
      default:
        fail("invalid-operations", "Unknown transaction operation");
    }
  }
  const scene = {
    elements: order.map((id) => elements.get(id)),
    assets,
    ...(settings === undefined ? {} : { settings }),
  };
  const result = validateDocument({ ...before, scene, provenance });
  if (!sameJson(result.scene, before.scene) || !sameJson(result.provenance, before.provenance)) {
    if (before.revision === Number.MAX_SAFE_INTEGER) fail("limit", "Revision limit exceeded");
    result.revision++;
  }
  return result;
}

export function scopeElements(document, scope, selectedIds = []) {
  if (!scope || !["document", "selection"].includes(scope.kind)) fail("invalid-scope", "An explicit scope is required");
  if (scope.kind === "document") return document.scene.elements;
  if (
    !Array.isArray(scope.ids) ||
    !scope.ids.length ||
    scope.ids.length > 1_000 ||
    new Set(scope.ids).size !== scope.ids.length
  )
    fail("invalid-scope", "Select one or more unique elements");
  const selected = new Set(selectedIds);
  const elements = new Map(document.scene.elements.map((element) => [element.id, element]));
  if (scope.ids.some((id) => !selected.has(id) || !elements.has(id)))
    fail("invalid-scope", "The scope must match selected elements");
  return scope.ids.map((id) => elements.get(id));
}
