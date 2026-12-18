/**
 * What a game held at a failed step reads to show itself: the stop, where the thing the
 * script ran for is drawn, and the lines around the stop as the file has them now. Reads
 * only: nothing here changes the game.
 */
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { call, commands } from "@/platform/ipc";
import { boxOnPicture } from "./model";
import { excerpt, holds, stopOf, type ExcerptLine, type Stop } from "./stop";
import { boxesOf, useStudio } from "./store";

/** The stop the game is held at, with its picture still there; null otherwise. */
export function useHeld(): Stop | null {
  const stop = useStudio(useShallow(stopOf));
  const drawn = useStudio((s) => s.picture !== null);
  return holds(stop, drawn) ? stop : null;
}

/** The thing the script was running for, as the list names it: its id, and its name. */
export function useStopThing(stop: Stop | null): { id: string; name: string } | null {
  return useThing(stop?.entity ?? null);
}

/** A thing as the engine names it (its id or its name), as the list knows it: its id and its name. */
export function useThing(entity: string | null): { id: string; name: string } | null {
  const entities = useStudio((s) => s.entities);
  if (!entity) return null;
  const its = entities.find((e) => e.id === entity || e.name === entity);
  return its ? { id: its.id, name: its.name ?? its.id } : null;
}

export interface OnPicture {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where a thing is drawn on the held picture, in hundredths of it; null when it draws nothing. */
export function useBoxOf(id: string | null): OnPicture | null {
  const picture = useStudio((s) => s.picture);
  // The box with what it was read for: a new thing or picture is read afresh.
  const [read, setRead] = useState<{ id: string; of: object; box: OnPicture } | null>(null);
  useEffect(() => {
    if (!id || !picture) return;
    let live = true;
    void boxesOf([id]).then((boxes) => {
      if (live && boxes[0]) setRead({ id, of: picture, box: boxOnPicture(boxes[0], picture) });
    });
    return () => {
      live = false;
    };
  }, [id, picture]);
  return read && read.id === id && read.of === picture ? read.box : null;
}

/** The lines around the stop, read from the file as it is on disk now; null until read. */
export function useExcerpt(stop: Stop, before = 1): ExcerptLine[] | null {
  const { file, line } = stop;
  const [read, setRead] = useState<{ file: string; line: number; lines: ExcerptLine[] } | null>(null);
  useEffect(() => {
    if (!file || line === null) return;
    let live = true;
    call(commands.fsReadText(file))
      .then((text) => live && setRead({ file, line, lines: excerpt(text, line, 1, before) }))
      .catch(() => live && setRead({ file, line, lines: [] }));
    return () => {
      live = false;
    };
  }, [file, line, before]);
  return read && read.file === file && read.line === line ? read.lines : null;
}

/** The lines of a file as it is on disk now; null until read, empty when it cannot be. */
export function useFileLines(file: string | null): string[] | null {
  const [read, setRead] = useState<{ file: string; lines: string[] } | null>(null);
  useEffect(() => {
    if (!file) return;
    let live = true;
    call(commands.fsReadText(file))
      .then((text) => live && setRead({ file, lines: text.split("\n") }))
      .catch(() => live && setRead({ file, lines: [] }));
    return () => {
      live = false;
    };
  }, [file]);
  return read && read.file === file ? read.lines : null;
}
