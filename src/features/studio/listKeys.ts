/**
 * The arrows in a list are the list's: with the focus in Things, Assets or any list, Up
 * and Down move the list's selection and never the picked thing, whose arrows are the game
 * view's only. The context says the focus is in a list; the nudges' keys stand aside for it.
 */
import { setContext } from "@/platform/context";

/** Context key: the focus is in a list (a listbox, tree, grid or menu), whose arrows are its own. */
export const IN_LIST_CONTEXT = "studio.inList";

const LISTS = '[role="listbox"], [role="tree"], [role="grid"], [role="menu"], [role="treegrid"]';

/** Whether `element` is in a list whose arrows are its own. */
export function inList(element: Element | null): boolean {
  return !!element?.closest(LISTS);
}

/** Keeps the list context as the focus moves. */
export function listContext(): () => void {
  const note = () => setContext(IN_LIST_CONTEXT, inList(document.activeElement));
  document.addEventListener("focusin", note);
  document.addEventListener("focusout", note);
  note();
  return () => {
    document.removeEventListener("focusin", note);
    document.removeEventListener("focusout", note);
    setContext(IN_LIST_CONTEXT, false);
  };
}

/**
 * Up and Down (Home and End) in a list of options move to the option before or after the one
 * with the focus, or the picked one: `pick` is told its id. Left and Right are kept from the
 * game view too. True when the key was the list's.
 */
export function listArrow(
  key: string,
  list: HTMLElement,
  pick: (id: string) => void,
  idOf: (option: HTMLElement) => string | null,
): boolean {
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return false;
  if (key === "ArrowLeft" || key === "ArrowRight") return true;
  const options = [...list.querySelectorAll<HTMLElement>('[role="option"]')].filter((o) => idOf(o) !== null);
  if (!options.length) return true;
  const active = document.activeElement as HTMLElement | null;
  let at = options.findIndex((o) => o === active || o.contains(active));
  if (at < 0) at = options.findIndex((o) => o.getAttribute("aria-selected") === "true");
  const next =
    key === "Home"
      ? 0
      : key === "End"
        ? options.length - 1
        : at < 0
          ? 0
          : Math.max(0, Math.min(options.length - 1, at + (key === "ArrowDown" ? 1 : -1)));
  const option = options[next]!;
  option.focus();
  option.scrollIntoView?.({ block: "nearest" });
  const id = idOf(option);
  if (id) pick(id);
  return true;
}
