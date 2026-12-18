/**
 * The rows of the Assets' order menu: one per order, each running the one action
 * (`studio.assets.sort`) with its order as the argument.
 */
import type { MenuItem } from "@/ui";
import type { SortBy } from "./gameFiles";

export const SORT_ACTION = "studio.assets.sort";

/** The orders, as the menu lists them, each with the name the button and its row say. */
export const SORTS: readonly (readonly [SortBy, string])[] = [
  ["changed", "Last changed"],
  ["name", "Name"],
  ["kind", "Kind"],
  ["size", "Size"],
];

/** What the button says of an order. */
export const sortName = (sort: SortBy): string => SORTS.find(([by]) => by === sort)![1];

/** The menu's rows, the order in use checked; `label` puts a name through the text catalog. */
export function sortRows(sort: SortBy, label: (name: string) => string): MenuItem[] {
  return SORTS.map(([by, name]) => ({
    kind: "action" as const,
    action: SORT_ACTION,
    // The order's name itself: the menu keys a row by its action and a text argument.
    arg: by,
    label: label(name),
    checked: sort === by,
  }));
}
