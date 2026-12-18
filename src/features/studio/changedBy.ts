/**
 * Which agent's hand last changed a value of a thing, as the engine saw it this session: each
 * hand's newest write of a value (`session.hands`: the thing, the part, the field and the
 * step), put in order by the session's one counter of changes (`session.writes`). The engine
 * keeps one such write a hand, so only an agent's newest is known, and a value a person wrote
 * after it is theirs. Nothing here is worked out by the editor: a name and a step are the engine's.
 */
import { useMemo, useRef, useSyncExternalStore } from "react";
import { tones, useHandWrites, type HandWrite, type Tone } from "./hands";
import { useParty, type Hand } from "./party";
import { useStudio } from "./store";
import { sameData } from "./settled";
import { thingById } from "./thingIndex";

export interface ChangedBy {
  who: string;
  /** The agent's colour, as its lane has it. */
  tone: Tone;
  step: number;
  /** The field, where several were asked of. */
  field: string;
}

type Thing = { id: string; name: string | null };

/** Whether the engine's word for a thing (its name, or its id when it has none) is this thing. */
const names = (thing: Thing, said: string) => said === thing.id || (thing.name !== null && said === thing.name);

/** Where a hand's newest change to the thing stands on the session's counter; 0 when it is not listed. */
function newest(hand: Hand, writes: readonly HandWrite[], thing: Thing): number {
  let n = 0;
  for (const w of writes)
    if (w.hand === hand.hand && w.what.startsWith("world.") && names(thing, w.name)) n = Math.max(n, w.n);
  const last = hand.last_change;
  return n || (last && names(thing, last.name) ? last.n : 0);
}

/** The hands whose newest write of a value is to this thing, the newest first. */
function writers(hands: readonly Hand[], writes: readonly HandWrite[], thing: Thing): Hand[] {
  return hands
    .filter((h) => h.last_write && names(thing, h.last_write.entity))
    .map((h) => ({ h, n: newest(h, writes, thing) }))
    .sort((a, b) => b.n - a.n || b.h.last_write!.step - a.h.last_write!.step)
    .map(({ h }) => h);
}

const said = (hands: readonly Hand[], hand: Hand): ChangedBy => ({
  who: hand.who,
  tone: tones(hands).get(hand.hand) ?? "blu",
  step: hand.last_write!.step,
  field: hand.last_write!.field,
});

/** The agent that last wrote this value, with the step; null when a person did, or it is not known. */
export function changedBy(
  hands: readonly Hand[],
  writes: readonly HandWrite[],
  thing: Thing,
  component: string,
  field: string,
): ChangedBy | null {
  const last = writers(hands, writes, thing).find(
    (h) => h.last_write!.component === component && h.last_write!.field === field,
  );
  if (!last || last.kind !== "agent") return null;
  const { field: _field, ...by } = said(hands, last);
  return by as ChangedBy;
}

/** The agent whose write of a value of the thing is the newest the engine saw; null when a person's is. */
export function thingChangedBy(hands: readonly Hand[], writes: readonly HandWrite[], thing: Thing): ChangedBy | null {
  const last = writers(hands, writes, thing)[0];
  return last && last.kind === "agent" ? said(hands, last) : null;
}

/** The picked thing, as the engine names it. */
function usePicked(): Thing | null {
  const id = useStudio((s) => s.selection);
  const name = useStudio((s) => thingById(s.entities, s.selection)?.name ?? null);
  return useMemo(() => (id ? { id, name } : null), [id, name]);
}

/**
 * What `compute` answers from the hands and their writes, read again when either changes and
 * kept while it is the same data: a field asks whose hand changed it, and is drawn again only
 * when that answer changes, not at each write of any hand (an edit's own write among them).
 */
function useFromHands<T>(compute: (hands: readonly Hand[] | null, writes: readonly HandWrite[]) => T): T {
  const held = useRef<{ value: T } | null>(null);
  const snapshot = () => {
    const value = compute(useParty.getState().hands, useHandWrites.getState().writes ?? []);
    if (held.current && sameData(held.current.value, value)) return held.current.value;
    held.current = { value };
    return value;
  };
  return useSyncExternalStore((told) => {
    const offs = [useParty.subscribe(told), useHandWrites.subscribe(told)];
    return () => offs.forEach((off) => off());
  }, snapshot);
}

/** Who last changed one of these values of the picked thing: the first of them an agent's hand wrote. */
export function useChangedBy(component: string, fields: readonly string[]): ChangedBy | null {
  const thing = usePicked();
  return useFromHands((hands, writes) => {
    if (!thing || !hands) return null;
    for (const field of fields) {
      const by = changedBy(hands, writes, thing, component, field);
      if (by) return { ...by, field };
    }
    return null;
  });
}

/** The agent that last changed a value of the picked thing. */
export function useThingChangedBy(): ChangedBy | null {
  const thing = usePicked();
  return useFromHands((hands, writes) => (thing && hands ? thingChangedBy(hands, writes, thing) : null));
}
