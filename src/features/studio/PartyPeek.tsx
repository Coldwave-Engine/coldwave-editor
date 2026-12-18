/**
 * In a hand's opened row in Party: the game where that hand is. The picture is the one game's
 * own, drawn again here across its whole width and cut to the band around the thing the hand
 * is on (the engine's word for which thing, and for where it is drawn), with the hand's name
 * on it as in the picture itself. A hand that is on nothing drawn has no picture here.
 */
import { useEffect, useRef, useState } from "react";
import { useAgents } from "@/features/agents/store";
import { useTx } from "@/platform/i18n";
import { drawnIn, type DrawnBox } from "./boxes";
import { onShown, shownCanvas } from "./frames";
import { heldThings, tones, useHandWrites } from "./hands";
import { useParty, type Hand } from "./party";
import { useStudio } from "./store";
import hands from "./Hands.module.css";
import styles from "./Column.module.css";

/** The peek's picture, in CSS pixels: the frame's. */
export const PEEK = { width: 320, height: 132 };

/** The thing a hand is on: its newest change to the world, else the thing of its last write. */
function useThingOf(hand: Hand): { name: string; working: boolean } | null {
  const all = useParty((s) => s.hands);
  const writes = useHandWrites((s) => s.writes);
  const tasks = useAgents((s) => s.tasks);
  const held =
    all && writes
      ? heldThings(all, writes, (task) => tasks.get(task)?.status).find(
          (t) => t.hand === hand.hand && t.mark !== "earlier",
        )
      : undefined;
  if (held) return { name: held.name, working: held.mark === "now" };
  return hand.last_write ? { name: hand.last_write.entity, working: false } : null;
}

/** The band of the picture shown: the whole width, the peek's share of the height around `box`. */
export function peekBand(box: { y: number; h: number }, picture: { width: number; height: number }) {
  const scale = PEEK.width / picture.width;
  const tall = Math.min(picture.height, PEEK.height / scale);
  // Frame units count up from the foot; the band is said from the top, as a canvas draws.
  const middle = picture.height - box.y;
  const top = Math.max(0, Math.min(picture.height - tall, middle - tall / 2));
  return { scale, top, tall };
}

export function PartyPeek({ hand }: { hand: Hand }) {
  const tx = useTx();
  const picture = useStudio((s) => s.picture);
  const entities = useStudio((s) => s.entities);
  const all = useParty((s) => s.hands);
  const thing = useThingOf(hand);
  const entity = thing
    ? (entities.find((e) => e.name === thing.name) ?? entities.find((e) => e.id === thing.name))
    : null;
  const id = entity?.id ?? null;
  const [box, setBox] = useState<DrawnBox | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = picture?.width ?? 0;
  const height = picture?.height ?? 0;
  useEffect(() => {
    if (!id || !width || !height) return;
    let live = true;
    let reading = false;
    const read = () => {
      if (reading) return;
      reading = true;
      void drawnIn({ width, height })
        .then((got) => live && setBox(got.find((b) => b.id === id) ?? null))
        .catch(() => live && setBox(null))
        .finally(() => {
          reading = false;
        });
    };
    read();
    const stop = onShown(read);
    return () => {
      live = false;
      stop();
    };
  }, [id, width, height]);
  const band = box && picture ? peekBand(box, picture) : null;
  const { top, tall } = band ?? { top: 0, tall: 0 };
  useEffect(() => {
    const on = canvas.current;
    if (!on || !tall || !height) return;
    const draw = () => {
      const from = shownCanvas();
      if (!from || !from.height) return;
      const k = from.height / height;
      const to = on.getContext("2d");
      if (!to) return;
      to.imageSmoothingEnabled = false;
      to.clearRect(0, 0, on.width, on.height);
      to.drawImage(from, 0, top * k, from.width, tall * k, 0, 0, on.width, on.height);
    };
    draw();
    return onShown(draw);
  }, [top, tall, height]);
  if (!box || !band || !picture || !thing || !id) return null;
  const tone = tones(all ?? []).get(hand.hand) ?? "blu";
  const shownHigh = Math.round(band.tall * band.scale);
  const at = {
    left: (box.x - box.w / 2) * band.scale,
    top: (picture.height - (box.y + box.h / 2) - band.top) * band.scale,
    width: box.w * band.scale,
    height: box.h * band.scale,
  };
  const who = hand.who;
  const name = entity?.name ?? thing.name;
  // The name stays inside the picture: under the thing where there is no room over it.
  const under = at.top < 26;
  return (
    <div
      className={styles.partyPicture}
      role="img"
      aria-label={tx`The game where ${who} is: ${name}`}
      data-party-picture={id}
      data-tone={tone}
      style={{ height: shownHigh }}
    >
      <canvas ref={canvas} width={PEEK.width} height={shownHigh} />
      <span className={hands.onThing} style={at} />
      <span
        className={hands.tag}
        data-mark={thing.working ? "now" : "changed"}
        style={
          at.left > PEEK.width / 2
            ? { right: PEEK.width - at.left - at.width, top: under ? at.top + at.height + 30 : at.top, marginLeft: 0 }
            : { left: Math.max(3, at.left), top: under ? at.top + at.height + 30 : at.top }
        }
      >
        {who} · {name}
      </span>
    </div>
  );
}
