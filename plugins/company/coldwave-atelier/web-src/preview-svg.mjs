import { DocumentError } from "./core.mjs";

const GROUP_ATTRIBUTES = new Set(["stroke-linecap", "transform"]);
const PATH_ATTRIBUTES = new Set([
  "d",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "fill",
  "fill-rule",
  "clip-rule",
]);
const SVG = "http://www.w3.org/2000/svg";
const yieldTask = () =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });

// Only the detached review image is simplified; document and downloadable SVG stay untouched.
export async function compactPreviewSvg(
  svg,
  { signal, check, now = () => performance.now(), yieldWork = yieldTask } = {},
) {
  const current = () => {
    if (signal?.aborted) throw new DocumentError("cancelled", "The request was cancelled");
    check?.();
  };
  current();
  // Selector styles can distinguish a group from its child. Keep those exports verbatim.
  const fontFacesOnly = /^(?:\s*@font-face\s*\{[^{}]*\})*\s*$/;
  if ([...svg.querySelectorAll("style")].some((style) => !fontFacesOnly.test(style.textContent))) return svg;
  let started = now();
  for (const group of [...svg.children]) {
    if (now() - started >= 4) {
      await yieldWork();
      current();
      started = now();
    }
    if (
      group.namespaceURI !== SVG ||
      group.localName !== "g" ||
      group.children.length !== 1 ||
      [...group.childNodes].some((node) => node.nodeType !== 1 && (node.nodeType !== 3 || node.textContent.trim())) ||
      group.getAttributeNames().some((name) => !GROUP_ATTRIBUTES.has(name))
    )
      continue;
    const path = group.firstElementChild;
    if (
      path.namespaceURI !== SVG ||
      path.localName !== "path" ||
      path.childNodes.length ||
      path.getAttributeNames().some((name) => !PATH_ATTRIBUTES.has(name))
    )
      continue;
    for (const name of group.getAttributeNames()) {
      if (!path.hasAttribute(name)) path.setAttribute(name, group.getAttribute(name));
    }
    group.replaceWith(path);
  }
  current();
  return svg;
}
