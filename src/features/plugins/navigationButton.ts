import { tx } from "@/platform/i18n";
import { useRemote } from "@/platform/remote";
import { useProject } from "@/platform/project";
import { openPopup } from "@/editor/lsp/popupStore";
import { gutterIconMarkup, isIconName } from "@/ui/icons";
import type { Location } from "@/platform/ipc";

async function openTargets(targets: Location[], element: HTMLElement) {
  if (useProject.getState().opening) return;
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  const current = () =>
    element.isConnected &&
    !useProject.getState().opening &&
    useProject.getState().project === project &&
    useRemote.getState().session === remote;
  const { navigateTo, locationItems } = await import("@/editor/lsp/navigation");
  if (!current()) return;
  if (targets.length === 1) {
    await navigateTo(targets[0]!);
    return;
  }
  const items = await locationItems(targets, current);
  if (!current()) return;
  const rect = element.getBoundingClientRect();
  openPopup({
    kind: "list",
    title: tx`Choose Mapping Target`,
    anchor: { x: rect.left, y: rect.bottom + 2 },
    items: items.map((item) => ({ ...item, run: () => (current() ? item.run() : undefined) })),
  });
}
/** Shared ordinary-click and keyboard navigation for interactive and indexed markers. */
export function navigationButton(targets: Location[], icon: string, tooltip?: string | null): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cm-plugin-mapping-button";
  const places = targets.map((t) => `${t.path.split("/").pop()}:${t.range.start.line + 1}`);
  button.title = (tooltip ? [tooltip, ...places] : places).join("\n");
  button.setAttribute("aria-label", tx`Go to mapping: ${button.title}`);
  button.innerHTML = gutterIconMarkup(isIconName(icon) ? icon : "arrow-right") ?? "";
  button.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    void openTargets(targets, button);
  };
  return button;
}
