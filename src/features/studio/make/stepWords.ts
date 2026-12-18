/** Saved facts for chain cards. An absent fact is never replaced by a made-up value. */
import { tx } from "@/platform/i18n";
import type { SourceNote } from "../notes";

export function stepName(path: string): string {
  return path.split("/").pop() || path;
}

export function stepCost(note: SourceNote): string {
  const cost = note.cost;
  if (cost === "stub · no cost" || cost === "0.00 · stub") return tx("no cost");
  if (cost) return cost;
  return note.service === "stub" || note.by === "stub" ? tx("no cost") : tx("—");
}

export function stepTime(note: SourceNote): string {
  if (!note.kept) return tx("—");
  const ms = note.kept.startsWith("@") ? Number(note.kept.slice(1)) * 1000 : Date.parse(note.kept);
  return Number.isFinite(ms)
    ? new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })
    : tx("—");
}
