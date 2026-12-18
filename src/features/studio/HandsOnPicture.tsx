/**
 * Agents' hands in the picture: the agent's name on the thing its hand is on (filled while its
 * conversation works, outlined once its turn is over), and quiet corners on what it changed
 * before that. Which thing is the engine's word (`session.writes`); where it is drawn is the
 * engine's too (boxes.ts), read again with each picture shown. With a hand followed (the eye
 * on its lane), the picture frames the thing that hand is on each time it moves to another.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useAgents } from "@/features/agents/store";
import { useTx } from "@/platform/i18n";
import { drawnIn, type DrawnBox } from "./boxes";
import { onShown } from "./frames";
import { heldThings, useHandWrites, type HeldThing } from "./hands";
import { atWholeScale, framed, look, measured } from "./lens";
import { boxOnPicture } from "./model";
import type { Size } from "./model";
import { useParty } from "./party";
import { useStudio } from "./store";
import { useCopies } from "./copies";
import { useEachShown } from "./CopiesSeen";
import { usePresence } from "./PartyPresence";
import { copyThings, looksOf } from "./partyLook";
import styles from "./Hands.module.css";

/** What the agents' hands are on, by the thing's id. */
export function useHeldThings(): Map<string, HeldThing> {
  const hands = useParty((s) => s.hands);
  const writes = useHandWrites((s) => s.writes);
  const tasks = useAgents((s) => s.tasks);
  const entities = useStudio((s) => s.entities);
  return useMemo(() => {
    const held = new Map<string, HeldThing>();
    if (!hands || !writes) return held;
    for (const thing of heldThings(hands, writes, (task) => tasks.get(task)?.status)) {
      // The engine names a thing by its scene name, and a nameless one by its id.
      const entity = entities.find((e) => e.name === thing.name) ?? entities.find((e) => e.id === thing.name);
      if (entity) held.set(entity.id, thing);
    }
    return held;
  }, [hands, writes, tasks, entities]);
}

/** Where everything is drawn, read with each picture while a hand is on something. */
export function useDrawn(on: boolean, picture: Size): DrawnBox[] {
  const [drawn, setDrawn] = useState<DrawnBox[]>([]);
  const { width, height } = picture;
  useEffect(() => {
    if (!on) return;
    let live = true;
    let reading = false;
    let again = false;
    const read = () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      void drawnIn({ width, height })
        .then((got) => live && setDrawn(got))
        .catch(() => live && setDrawn([]))
        .finally(() => {
          reading = false;
          if (live && again) {
            again = false;
            read();
          }
        });
    };
    read();
    const stop = onShown(read);
    return () => {
      live = false;
      stop();
    };
  }, [on, width, height]);
  return on ? drawn : [];
}

/**
 * What each live copy's change is about, in your game's picture: the things its parts name, by
 * id, with whose copy it is. Drawn dashed, "Codex 2 · bat · in its copy", where no hand of the
 * game is on the thing (agents frame 9's "on trial" tag, for a change in a copy).
 */
function useCopyThings(): Map<string, { who: string; hand: number | null; copy: string }> {
  const copies = useCopies((s) => s.copies);
  const each = useEachShown();
  const entities = useStudio((s) => s.entities);
  const hands = useParty((s) => s.hands);
  return useMemo(() => {
    const on = new Map<string, { who: string; hand: number | null; copy: string }>();
    if (each) return on;
    for (const copy of copies ?? []) {
      if (copy.state === "parked" || !copy.files?.length) continue;
      const who = (copy.hand != null && hands?.find((h) => h.hand === copy.hand)?.who) || copy.who || copy.copy;
      for (const name of copyThings(copy)) {
        const entity = entities.find((e) => e.name === name);
        if (entity && !on.has(entity.id)) on.set(entity.id, { who, hand: copy.hand ?? null, copy: copy.copy });
      }
    }
    return on;
  }, [copies, each, entities, hands]);
}

export function HandsOnPicture({ picture }: { picture: Size }) {
  const tx = useTx();
  const held = useHeldThings();
  const inCopies = useCopyThings();
  const { rows, tone } = usePresence();
  const looks = useMemo(() => looksOf(rows, tone), [rows, tone]);
  const drawn = useDrawn(held.size > 0 || inCopies.size > 0, picture);
  const named = useStudio((s) => s.entities);
  const follow = useHandWrites((s) => s.follow);
  const writes = useHandWrites((s) => s.writes);
  // The newest write of each hand to each thing, by the engine's count: a new one pulses once.
  const newest = (hand: number, name: string) =>
    writes?.reduce((n, w) => (w.hand === hand && w.name === name && w.n > n ? w.n : n), 0) ?? 0;
  const spots = [...held.entries()].flatMap(([id, thing]) => {
    const box = drawn.find((b) => b.id === id);
    return box ? [{ id, thing, spot: boxOnPicture(box, picture) }] : [];
  });
  // The picture goes where the followed hand is: framed once for each thing it moves to.
  const framedFor = useRef<string | null>(null);
  const on = spots.find((s) => s.thing.hand === follow && s.thing.mark !== "earlier");
  useEffect(() => {
    if (follow === null) framedFor.current = null;
    if (!on || framedFor.current === on.id) return;
    const m = measured();
    if (!m) return;
    framedFor.current = on.id;
    look(atWholeScale(framed(on.spot, m.fitted, m.stage), m.fitted, m.frameWidth), m);
  }, [follow, on]);
  const copySpots = [...inCopies.entries()].flatMap(([id, copy]) => {
    if (held.has(id)) return [];
    const box = drawn.find((b) => b.id === id);
    return box ? [{ id, copy, spot: boxOnPicture(box, picture) }] : [];
  });
  const needs = (hand: number | null) => hand !== null && looks.get(hand)?.state === "needsYou";
  return (
    <>
      {copySpots.map(({ id, copy, spot }) => {
        const at = { left: `${spot.left}%`, top: `${spot.top}%`, width: `${spot.width}%`, height: `${spot.height}%` };
        const name = named.find((e) => e.id === id)?.name ?? id;
        const waits = needs(copy.hand);
        return (
          <span key={`copy:${id}`} data-tone={copy.hand !== null ? (looks.get(copy.hand)?.tone ?? "blu") : "blu"}>
            <span className={styles.inCopy} data-copy-on={id} style={at} />
            <span
              className={styles.tag}
              data-copy-tag={id}
              data-mark="copy"
              data-needs={waits || undefined}
              style={{ left: at.left, top: at.top }}
              title={tx`${copy.who} changes ${name} in its own copy; nothing of it is in your game yet`}
            >
              {waits ? tx`${copy.who} · ${name} · needs you` : tx`${copy.who} · ${name} · in its copy`}
            </span>
          </span>
        );
      })}
      {spots.map(({ id, thing, spot }) => {
        const at = { left: `${spot.left}%`, top: `${spot.top}%`, width: `${spot.width}%`, height: `${spot.height}%` };
        const name = named.find((e) => e.id === id)?.name ?? id;
        const who = thing.who;
        return thing.mark === "earlier" ? (
          <span key={id} className={styles.corners} data-hand-earlier={id} data-tone={thing.tone} style={at}>
            <i />
          </span>
        ) : (
          <span key={id} data-tone={thing.tone}>
            <span
              key={newest(thing.hand, thing.name)}
              className={styles.onThing}
              data-hand-on={id}
              data-mark={thing.mark}
              style={at}
            />
            <span
              className={styles.tag}
              data-hand-tag={id}
              data-mark={thing.mark}
              data-needs={needs(thing.hand) || undefined}
              style={{ left: at.left, top: at.top }}
              title={thing.mark === "now" ? tx`${who} is working on ${name}` : tx`${who} changed ${name}`}
            >
              {needs(thing.hand) ? tx`${who} · ${name} · needs you` : `${who} · ${name}`}
            </span>
          </span>
        );
      })}
    </>
  );
}
