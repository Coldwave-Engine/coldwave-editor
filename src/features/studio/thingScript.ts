/**
 * The picked thing's script and its tuning numbers, for the docked Inspector's Script section.
 * The engine has no word for which script runs for a thing (r289); what it does answer is
 * every place the game names a part, a thing or a tuning number (`graph.uses`, read from the
 * files' text). The thing's script is the script that names the thing's own parts (the ones the
 * game declares) or the thing itself the most; its numbers are the `[tuning]` numbers that
 * script reads. A thing whose own parts and name no script names has no Script section.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";
import { useTuning } from "./tuning";
import { thingById } from "./thingIndex";

interface Use {
  file: string;
  line: number;
  how: string;
}

interface ThingScript {
  /** The script's file from the project file's folder, and the first line that names the thing. */
  file: string;
  line: number;
  /** The `[tuning]` numbers it reads, by name. */
  tuning: string[];
}

/** What a script call is, as `graph.uses` says how a place names something: not a scene's or the project file's line. */
const inScript = (use: Use) => use.how !== "scene" && use.how !== "project";

/** The answers so far, by what was asked (`part:Hero`), for the game they were asked of. */
let asked: { of: string; uses: Map<string, Promise<Use[]>> } = { of: "", uses: new Map() };

function usesOf(kind: string, name: string): Promise<Use[]> {
  // Asked again once a script is saved: what it names may have changed.
  const { project, reloads } = useStudio.getState();
  const of = `${project}|${reloads.length}`;
  if (asked.of !== of) asked = { of, uses: new Map() };
  const key = `${kind}:${name}`;
  let said = asked.uses.get(key);
  if (!said) {
    said = call(commands.engineRead("graph.uses", JSON.stringify({ kind, name })))
      .then((text) => ((JSON.parse(text) as { uses?: Use[] }).uses ?? []).filter(inScript))
      .catch(() => []);
    asked.uses.set(key, said);
  }
  return said;
}

/** The script that names the most of what is asked about, and the first line it does so; null for none. */
function scriptOf(uses: readonly Use[]): { file: string; line: number } | null {
  const count = new Map<string, number>();
  for (const use of uses) count.set(use.file, (count.get(use.file) ?? 0) + 1);
  const file = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  if (!file) return null;
  const line = Math.min(...uses.filter((u) => u.file === file).map((u) => u.line));
  return { file, line };
}

const useThingScript = create<{ entity: string | null; script: ThingScript | null }>(() => ({
  entity: null,
  script: null,
}));

let reading = 0;

async function read(entity: string, name: string | null, own: readonly string[], numbers: readonly string[]) {
  const mine = ++reading;
  const named = (
    await Promise.all([...own.map((part) => usesOf("part", part)), ...(name ? [usesOf("thing", name)] : [])])
  ).flat();
  const found = scriptOf(named);
  let tuning: string[] = [];
  if (found) {
    const reads = await Promise.all(numbers.map((n) => usesOf("tuning", n)));
    // In the order the script first reads them, as a person reading it meets them.
    const first = numbers.map((_, i) =>
      Math.min(...reads[i]!.filter((use) => use.file === found.file).map((use) => use.line)),
    );
    tuning = numbers
      .map((n, i) => ({ n, at: first[i]! }))
      .filter(({ at }) => Number.isFinite(at))
      .sort((a, b) => a.at - b.at)
      .map(({ n }) => n);
  }
  if (mine !== reading) return;
  useThingScript.setState({ entity, script: found ? { ...found, tuning } : null });
}

/** Reads the picked thing's script when the pick, its parts or the game's numbers change. */
export function useReadThingScript(): ThingScript | null {
  const entity = useStudio((s) => s.selection);
  const name = useStudio((s) => thingById(s.entities, s.selection)?.name ?? null);
  const own = useStudio((s) => {
    const declared = new Set(s.components.filter((c) => c.declared).map((c) => c.name));
    return s.values
      .filter((c) => declared.has(c.component))
      .map((c) => c.component)
      .join(",");
  });
  const numbers = useTuning((s) => (s.values ?? []).map((t) => t.name).join(","));
  const reloads = useStudio((s) => s.reloads.length);
  useEffect(() => {
    if (!entity) return;
    void read(entity, name, own ? own.split(",") : [], numbers ? numbers.split(",") : []);
  }, [entity, name, own, numbers, reloads]);
  return useThingScript((s) => (s.entity === entity ? s.script : null));
}
