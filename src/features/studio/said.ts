/**
 * What the game says while it runs: the lines its scripts print, each with the place of
 * the `print`, and its warnings. Read from the engine a few times a second while the game
 * moves or a script is held; the latest 200 are kept.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import type { EngineSaidLine } from "@/bindings";
import { usePause } from "./pause";
import { useStudio } from "./store";

export const KEPT_LINES = 200;
const READ_MS = 400;

interface Said {
  lines: EngineSaidLine[];
  /** The number of the newest line the engine has made, and of the newest one looked at. */
  made: number;
  seen: number;
  /** The whole list is open over the rail. */
  open: boolean;
}

const none: Said = { lines: [], made: 0, seen: 0, open: false };
export const useSaid = create<Said>(() => none);

/** `main.luau:543 hello 3`; a warning has no place. */
export function saidText(line: EngineSaidLine): string {
  const place = line.name && line.line !== null ? `${line.name}:${line.line}` : null;
  return [place, line.text.replace(/\t/g, " ")].filter(Boolean).join(" ");
}

/** The lines after `more`, added to those kept; a game loaded again starts the list again. */
export function withMore(kept: readonly EngineSaidLine[], more: readonly EngineSaidLine[]): EngineSaidLine[] {
  return [...kept, ...more].slice(-KEPT_LINES);
}

/** How many lines came since the list was last looked at, beside the one the line shows. */
export function unseenMore(said: Pick<Said, "lines" | "seen">): number {
  return Math.max(0, said.lines.filter((line) => line.number > said.seen).length - 1);
}

let reading = false;

export async function readSaid(): Promise<void> {
  if (reading || useStudio.getState().phase !== "ready") return;
  reading = true;
  const project = useStudio.getState().project;
  try {
    const before = useSaid.getState();
    let said = await call(commands.engineSaid(before.made));
    // Fewer lines than were known: the game was loaded again and counts from the start.
    const again = said.made < before.made;
    if (again) said = await call(commands.engineSaid(0));
    if (useStudio.getState().project !== project) return;
    if (again) useSaid.setState({ ...none, open: before.open, lines: withMore([], said.lines), made: said.made });
    else if (said.lines.length) useSaid.setState({ lines: withMore(before.lines, said.lines), made: said.made });
  } catch {
    // An engine that keeps no log: there is nothing to show.
  } finally {
    reading = false;
  }
}

/** Opens the list, or shuts it; either way everything in it has been looked at. */
export function toggleSaid(open = !useSaid.getState().open) {
  useSaid.setState({ open, seen: useSaid.getState().made });
}

export function installSaid(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const follow = () => {
    const moving = useStudio.getState().playing || usePause.getState().pause !== null;
    if (moving === (timer !== null)) return;
    if (timer !== null) clearInterval(timer);
    timer = moving ? setInterval(() => void readSaid(), READ_MS) : null;
  };
  const stops = [
    useStudio.subscribe((s, was) => {
      if (s.project !== was.project || (s.phase !== "ready" && was.phase === "ready")) useSaid.setState(none);
      // A step by hand, a seek, a game started over: read once when it has landed.
      if (s.step !== was.step || s.phase !== was.phase || s.playing !== was.playing) void readSaid();
      follow();
    }),
    usePause.subscribe(follow),
  ];
  return () => {
    for (const stop of stops) stop();
    if (timer !== null) clearInterval(timer);
    useSaid.setState(none);
  };
}
