/**
 * Whether two things to draw are the same: the same parts with the same props, compared as a
 * memo would compare them. A row handed its fields as children (`PairRow`) is drawn again only
 * when one of them would show something new, not each time the part around it is drawn.
 */
import { isValidElement, type ReactNode } from "react";
import { sameData } from "./settled";

/** Props worked out anew each time from data (a reach, bounds, the words a text takes): compared as data. */
const DATA = new Set(["range", "bounds", "among"]);

export function sameDrawn(a: ReactNode, b: ReactNode): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameDrawn(x, b[i]));
  if (!isValidElement(a) || !isValidElement(b) || a.type !== b.type || a.key !== b.key) return false;
  const [pa, pb] = [a.props as Record<string, unknown>, b.props as Record<string, unknown>];
  const keys = Object.keys(pa);
  return (
    keys.length === Object.keys(pb).length &&
    keys.every((key) =>
      DATA.has(key) ? sameData(pa[key], pb[key]) : sameDrawn(pa[key] as ReactNode, pb[key] as ReactNode),
    )
  );
}
