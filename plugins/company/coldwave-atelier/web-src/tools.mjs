import { DocumentError } from "./core.mjs";
import { canonical, diffScenes, reduceTransaction, scopeElements } from "./transactions.mjs";

const MAX_OPERATIONS = 100;
const MAX_RESULTS = 1000;
const MAX_BYTES = 1024 * 1024;
const UPDATE_FIELDS = new Set([
  "x",
  "y",
  "width",
  "height",
  "angle",
  "strokeColor",
  "backgroundColor",
  "fillStyle",
  "strokeWidth",
  "strokeStyle",
  "roughness",
  "opacity",
  "text",
  "fontSize",
  "fontFamily",
  "textAlign",
]);
const SHAPES = new Set(["rectangle", "ellipse", "diamond", "text", "line", "arrow"]);
const fail = (code, message) => {
  throw new DocumentError(code, message);
};
const id = (value) => typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
const bounded = (value) => {
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_BYTES)
    fail("limit", "Tool result exceeds the size limit");
  return value;
};
function yieldTask(signal) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const finish = (cancelled) => {
      channel.port1.close();
      channel.port2.close();
      signal?.removeEventListener("abort", abort);
      if (cancelled) reject(new DocumentError("cancelled", "The request was cancelled"));
      else resolve();
    };
    const abort = () => finish(true);
    channel.port1.onmessage = () => finish(false);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    else channel.port2.postMessage(null);
  });
}

function properties(value, create = false) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("invalid", "Shape properties must be an object");
  for (const [key, val] of Object.entries(value)) {
    if (create && key === "id") {
      if (!id(val)) fail("invalid", "Invalid element id");
      continue;
    }
    if (create && key === "type") {
      if (!SHAPES.has(val)) fail("invalid", "Unsupported shape type");
      continue;
    }
    if (!UPDATE_FIELDS.has(key)) fail("invalid", "Unsupported shape property");
    if (["strokeColor", "backgroundColor"].includes(key)) {
      if (
        typeof val !== "string" ||
        !/^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent)$/.test(val)
      )
        fail("invalid", "Invalid shape color");
    } else if (key === "text") {
      if (typeof val !== "string" || val.length > 20_000) fail("invalid", "Invalid text");
    } else if (key === "fillStyle") {
      if (!["hachure", "cross-hatch", "solid", "zigzag"].includes(val)) fail("invalid", "Invalid fill style");
    } else if (key === "strokeStyle") {
      if (!["solid", "dashed", "dotted"].includes(val)) fail("invalid", "Invalid stroke style");
    } else if (key === "textAlign") {
      if (!["left", "center", "right"].includes(val)) fail("invalid", "Invalid text alignment");
    } else if (key === "fontFamily") {
      if (![1, 3, 5, 6, 7, 8].includes(val)) fail("invalid", "Unsupported font");
    } else if (!Number.isFinite(val) || Math.abs(val) > 1_000_000) fail("invalid", "Invalid numeric property");
    if (["width", "height", "strokeWidth", "roughness"].includes(key) && val < 0)
      fail("invalid", "Negative dimensions are invalid");
    if (key === "fontSize" && (val < 1 || val > 1000)) fail("invalid", "Invalid font size");
    if (key === "opacity" && (val < 0 || val > 100)) fail("invalid", "Invalid opacity");
  }
  return structuredClone(value);
}

function* compileOperationSteps(document, scope, selection, operations, createElement) {
  const allowed = new Set(scopeElements(document, scope, selection).map((element) => element.id));
  if (!Array.isArray(operations) || !operations.length || operations.length > MAX_OPERATIONS)
    fail("invalid", "A proposal requires bounded operations");
  let current = document;
  const normalized = [];
  const append = (ops) => {
    current = reduceTransaction(current, ops);
    normalized.push(...ops);
  };
  const get = (elementId) => {
    if (!allowed.has(elementId)) fail("out-of-scope", "An operation touches an element outside the proposal scope");
    const element = current.scene.elements.find((entry) => entry.id === elementId);
    if (!element) fail("missing-element", "The element no longer exists");
    return element;
  };
  const idsOf = (ids, minimum = 1) => {
    if (!Array.isArray(ids) || ids.length < minimum || ids.length > MAX_RESULTS || new Set(ids).size !== ids.length)
      fail("invalid", "Invalid element ids");
    return ids.map(get);
  };
  for (const operation of operations) {
    switch (operation?.op) {
      case "create": {
        const shape = properties(operation.element, true);
        if (!id(shape.id) || !SHAPES.has(shape.type) || current.scene.elements.some((entry) => entry.id === shape.id))
          fail("invalid", "A new unique shape id and type are required");
        const element = createElement(shape);
        allowed.add(element.id);
        append([{ op: "put", element }]);
        break;
      }
      case "update": {
        const element = get(operation.id);
        const changes = properties(operation.changes);
        if ("text" in changes && element.type !== "text") fail("invalid", "Text updates require a text element");
        const next = {
          ...element,
          ...changes,
          ...(changes.text === undefined ? {} : { originalText: changes.text }),
          version: (element.version ?? 0) + 1,
        };
        append([{ op: "put", element: next }]);
        break;
      }
      case "delete": {
        const deleted = new Set(idsOf(operation.ids).map((element) => element.id));
        const references = (element) =>
          [
            element.containerId,
            element.frameId,
            element.startBinding?.elementId,
            element.endBinding?.elementId,
            ...(element.boundElements ?? []).map((entry) => entry.id),
          ].filter(Boolean);
        const affected = current.scene.elements.filter(
          (element) => !deleted.has(element.id) && references(element).some((ref) => deleted.has(ref)),
        );
        for (const element of affected) get(element.id);
        append([
          ...affected.map((element) => ({
            op: "put",
            element: {
              ...element,
              ...(deleted.has(element.containerId) ? { containerId: null } : {}),
              ...(deleted.has(element.frameId) ? { frameId: null } : {}),
              ...(deleted.has(element.startBinding?.elementId) ? { startBinding: null } : {}),
              ...(deleted.has(element.endBinding?.elementId) ? { endBinding: null } : {}),
              boundElements: element.boundElements?.filter((entry) => !deleted.has(entry.id)) ?? null,
            },
          })),
          ...[...deleted].map((elementId) => ({ op: "remove", id: elementId })),
        ]);
        break;
      }
      case "group": {
        if (!id(operation.groupId)) fail("invalid", "A group id is required");
        if (
          current.scene.elements.some(
            (element) => !allowed.has(element.id) && element.groupIds?.includes(operation.groupId),
          )
        )
          fail("out-of-scope", "The group includes elements outside the scope");
        append(
          idsOf(operation.ids, 2).map((element) => ({
            op: "put",
            element: { ...element, groupIds: [...new Set([...(element.groupIds ?? []), operation.groupId])] },
          })),
        );
        break;
      }
      case "align":
      case "distribute": {
        if (!["x", "y"].includes(operation.axis)) fail("invalid", "Invalid alignment axis");
        const elements = idsOf(operation.ids, operation.op === "align" ? 2 : 3);
        const axis = operation.axis;
        const size = axis === "x" ? "width" : "height";
        if (elements.some((element) => (element.angle ?? 0) !== 0))
          fail("invalid", "Aligning rotated shapes is not supported");
        const min = Math.min(...elements.map((element) => element[axis]));
        const max = Math.max(...elements.map((element) => element[axis] + element[size]));
        if (operation.op === "align") {
          if (!["start", "center", "end"].includes(operation.edge)) fail("invalid", "Invalid alignment edge");
          append(
            elements.map((element) => ({
              op: "put",
              element: {
                ...element,
                [axis]:
                  operation.edge === "start"
                    ? min
                    : operation.edge === "end"
                      ? max - element[size]
                      : (min + max - element[size]) / 2,
              },
            })),
          );
        } else {
          const ordered = [...elements].sort((a, b) => a[axis] - b[axis]);
          const gap = (max - min - elements.reduce((sum, element) => sum + element[size], 0)) / (elements.length - 1);
          let position = min;
          append(
            ordered.map((element) => {
              const next = { ...element, [axis]: position };
              position += element[size] + gap;
              return { op: "put", element: next };
            }),
          );
        }
        break;
      }
      case "reorder": {
        const chosen = new Set(idsOf(operation.ids).map((element) => element.id));
        if (!["front", "back"].includes(operation.position)) fail("invalid", "Invalid ordering position");
        const rest = current.scene.elements.filter((element) => !chosen.has(element.id)).map((element) => element.id);
        const moved = current.scene.elements.filter((element) => chosen.has(element.id)).map((element) => element.id);
        append([{ op: "order", ids: operation.position === "front" ? [...rest, ...moved] : [...moved, ...rest] }]);
        break;
      }
      case "connect": {
        const from = get(operation.from);
        const to = get(operation.to);
        if (
          !id(operation.id) ||
          current.scene.elements.some((element) => element.id === operation.id) ||
          from.id === to.id
        )
          fail("invalid", "Invalid connector id or endpoints");
        const x = from.x + from.width / 2;
        const y = from.y + from.height / 2;
        const dx = to.x + to.width / 2 - x;
        const dy = to.y + to.height / 2 - y;
        const arrow = {
          ...createElement({ id: operation.id, type: "arrow", x, y, width: Math.abs(dx), height: Math.abs(dy) }),
          customData: { atelier: { relationship: { source: "ai-proposal", inferred: true } } },
          points: [
            [0, 0],
            [dx, dy],
          ],
          startBinding: { elementId: from.id, focus: 0, gap: 1 },
          endBinding: { elementId: to.id, focus: 0, gap: 1 },
        };
        allowed.add(arrow.id);
        append([
          { op: "put", element: arrow },
          ...[from, to].map((element) => ({
            op: "put",
            element: { ...element, boundElements: [...(element.boundElements ?? []), { id: arrow.id, type: "arrow" }] },
          })),
        ]);
        break;
      }
      default:
        fail("invalid", "Unsupported proposal operation");
    }
    yield;
  }
  return normalized;
}

export function compileOperations(...args) {
  const steps = compileOperationSteps(...args);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

export function createToolAdapter({
  document: adapter,
  selection,
  createElement,
  exportScene,
  normalizeScene = (scene) => scene,
  onProposal,
  makeId = () => crypto.randomUUID(),
}) {
  const proposals = new Map();
  const receipts = new Map();
  const base = (state) => ({ generation: state.generation, version: state.version });
  const target = (args, state) => {
    if (args.documentId !== state.target)
      fail("wrong-document", "This tool target belongs to a different editor frame");
  };
  const fresh = (requested, state) => {
    if (!requested || requested.generation !== state.generation || requested.version !== state.version)
      fail("stale", "The document changed; read it again");
    if (state.pending || state.conflict || state.frozen || state.blocked)
      fail("busy", "Finish the current edit before applying a proposal");
  };
  async function read(args) {
    await adapter.flush({ snapshot: false });
    const state = adapter.snapshot();
    target(args, state);
    const elements = scopeElements(state.document, args.scope ?? { kind: "document" }, selection());
    if (elements.length > MAX_RESULTS) fail("limit", "Narrow the scene scope");
    return bounded({
      documentId: state.target,
      persistentDocumentId: state.document.documentId,
      base: base(state),
      revision: state.document.revision,
      selection: selection(),
      elements: structuredClone(elements),
      assets: state.document.scene.assets.map(({ id: assetId, mimeType }) => ({ id: assetId, mimeType })),
    });
  }
  async function propose(args, signal) {
    args = structuredClone(args);
    await adapter.flush({ snapshot: false });
    const checkCurrent = () => {
      if (signal?.aborted) fail("cancelled", "The request was cancelled");
      const current = adapter.metadata?.() ?? adapter.snapshot();
      target(args, current);
      fresh(args.base, current);
    };
    checkCurrent();
    const state = adapter.snapshot();
    const nextTask = async () => {
      await yieldTask(signal);
      checkCurrent();
      scopeElements(state.document, args.scope, selection());
    };
    await nextTask();
    const steps = compileOperationSteps(state.document, args.scope, selection(), args.operations, createElement);
    let operations;
    for (;;) {
      const step = steps.next();
      if (step.done) {
        operations = step.value;
        break;
      }
      await nextTask();
    }
    const candidate = reduceTransaction(state.document, operations);
    await nextTask();
    const normalizedScene = normalizeScene(candidate.scene);
    await nextTask();
    const normalized = diffScenes(state.document.scene, normalizedScene);
    await nextTask();
    if (args.scope.kind === "selection") {
      const existingIds = new Set(state.document.scene.elements.map((element) => element.id));
      const allowed = new Set([
        ...args.scope.ids,
        ...candidate.scene.elements.filter((element) => !existingIds.has(element.id)).map((element) => element.id),
      ]);
      for (const operation of normalized) {
        if (
          (operation.op === "put" && !allowed.has(operation.element.id)) ||
          (operation.op === "remove" && !allowed.has(operation.id))
        )
          fail("out-of-scope", "Normalization also changes an unselected shape; expand the selection and review again");
        if (["assets", "settings"].includes(operation.op))
          fail("out-of-scope", "Selection proposals cannot replace document assets or settings");
      }
    }
    const preview = reduceTransaction(state.document, normalized);
    await nextTask();
    const proposalId = makeId();
    if (proposals.size >= 32) fail("limit", "Dismiss older proposals before creating another");
    const affectedIds = [
      ...new Set(
        normalized.flatMap((operation) =>
          operation.op === "put" ? [operation.element.id] : operation.op === "remove" ? [operation.id] : [],
        ),
      ),
    ];
    const proposal = {
      proposalId,
      documentId: state.target,
      base: base(state),
      scope: structuredClone(args.scope),
      normalized: structuredClone(normalized),
      preview,
      affectedIds,
      approved: false,
      receipt: null,
    };
    proposals.set(proposalId, proposal);
    const summary = {
      proposalId,
      documentId: state.target,
      base: base(state),
      affectedIds,
      operations: args.operations.map((operation) => operation.op),
      approved: false,
    };
    onProposal?.({
      ...structuredClone(summary),
      before: structuredClone(state.document.scene),
      after: structuredClone(preview.scene),
    });
    return bounded(summary);
  }
  async function apply(args, signal) {
    if (signal?.aborted) fail("cancelled", "The request was cancelled");
    const fingerprint = canonical({ documentId: args.documentId, proposalId: args.proposalId, base: args.base });
    if (!id(args.idempotencyKey)) fail("invalid", "A bounded idempotency key is required");
    const prior = receipts.get(args.idempotencyKey);
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        fail("idempotency-conflict", "The idempotency key was used for a different request");
      return structuredClone(prior.result);
    }
    const proposal = proposals.get(args.proposalId);
    if (!proposal || proposal.documentId !== args.documentId) fail("not-found", "The proposal is no longer available");
    if (!proposal.approved) fail("proposal-not-approved", "Review and approve the proposal in Atelier first");
    if (canonical(args.base) !== canonical(proposal.base)) fail("stale", "The proposal base does not match");
    if (proposal.receipt) {
      receipts.set(args.idempotencyKey, { fingerprint, result: proposal.receipt });
      return structuredClone(proposal.receipt);
    }
    await adapter.flush({ snapshot: false });
    const state = adapter.snapshot();
    target(args, state);
    fresh(proposal.base, state);
    scopeElements(state.document, proposal.scope, selection());
    await yieldTask(signal);
    const current = adapter.metadata?.() ?? adapter.snapshot();
    target(args, current);
    fresh(proposal.base, current);
    scopeElements(state.document, proposal.scope, selection());
    const resultState = await adapter.commit(proposal.normalized, {
      base: proposal.base,
      transactionId: `proposal:${proposal.proposalId}`,
      signal,
      snapshot: false,
    });
    const result = {
      documentId: state.target,
      proposalId: proposal.proposalId,
      base: base(resultState),
      revision: resultState.revision ?? resultState.document.revision,
      applied: true,
    };
    proposal.receipt = result;
    if (receipts.size >= 256) receipts.delete(receipts.keys().next().value);
    receipts.set(args.idempotencyKey, { fingerprint, result });
    return structuredClone(result);
  }
  async function exportValue(args, signal) {
    await adapter.flush({ snapshot: false });
    const state = adapter.snapshot();
    target(args, state);
    const elements = scopeElements(state.document, args.scope ?? { kind: "document" }, selection());
    if (!["atelier", "excalidraw", "svg", "png"].includes(args.format)) fail("invalid", "Unsupported export format");
    const check = () => {
      if (signal?.aborted) fail("cancelled", "The request was cancelled");
      const current = adapter.metadata?.() ?? adapter.snapshot();
      target(args, current);
      if (current.generation !== state.generation || current.version !== state.version)
        fail("stale", "The document changed; read it again");
      if (current.pending || current.conflict || current.blocked)
        fail("busy", "Finish the current edit before exporting");
    };
    check();
    const exported = await exportScene({ ...state.document.scene, elements }, args.format, { signal, check });
    check();
    return bounded({ documentId: state.target, base: base(state), ...exported });
  }
  return {
    async request(request, { signal } = {}) {
      if (signal?.aborted) fail("cancelled", "The request was cancelled");
      bounded(request);
      switch (request.method) {
        case "scene_read":
          return read(request);
        case "scene_propose":
          return propose(request, signal);
        case "scene_apply":
          return apply(request, signal);
        case "scene_export":
          return exportValue(request, signal);
        default:
          fail("invalid", "Unknown scene tool");
      }
    },
    approve(proposalId) {
      const proposal = proposals.get(proposalId);
      if (!proposal) fail("not-found", "Proposal not found");
      proposal.approved = true;
    },
    dismiss(proposalId) {
      proposals.delete(proposalId);
    },
  };
}
