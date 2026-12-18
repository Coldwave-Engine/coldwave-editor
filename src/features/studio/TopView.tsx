/**
 * A 3D game seen flat from above (frame D9): rulers in metres along the picture's top (the
 * world's x) and its left edge (the world's z, nearer the bottom), from where the eye stands and
 * how much it shows; and each light's pool, a dashed circle as far as its `range` reaches, with
 * the light's mark at its middle. Where a light is is the engine's (`world.query` of `Light`, and
 * a thing under a placed parent where `world.entities` says it is in the world). Nothing is drawn
 * from any other view, or while the game plays (it is drawn from its own camera then).
 */
import { useEffect, useState, type RefObject } from "react";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { flatOf, useOwnEye, type Eye } from "./ownEye";
import { Rulers, usePlaced } from "./Rulers";
import { useStudio } from "./store";
import styles from "./TopView.module.css";

/** A light that reaches somewhere, where it is in the world, and how far. */
export interface Pool {
  id: string;
  name: string;
  x: number;
  z: number;
  range: number;
}

/** What of the world a flat eye from above shows across a picture `aspect` times as wide as tall: x to the right, z down. */
export function topShows(eye: Pick<Eye, "at" | "ortho">, aspect: number) {
  const tall = eye.ortho ?? 0;
  const wide = tall * aspect;
  return {
    left: eye.at[0] - wide / 2,
    right: eye.at[0] + wide / 2,
    // The picture's top is the far side, the world's -z.
    top: eye.at[2] - tall / 2,
    bottom: eye.at[2] + tall / 2,
  };
}

/** The lights `world.query` answers that reach somewhere (a point or a spot with a range); `placed` where a parent puts one. */
export function poolsOf(said: unknown, placed: ReadonlyMap<string, readonly (number | null)[]>): Pool[] {
  const things = (said as { entities?: unknown[] } | null)?.entities ?? [];
  const out: Pool[] = [];
  for (const one of things) {
    const t = one as {
      id?: string;
      name?: string | null;
      components?: { Light?: { kind?: unknown; range?: unknown }; Transform?: { x?: unknown; z?: unknown } };
    };
    const kind = t.components?.Light?.kind;
    const range = Number(t.components?.Light?.range);
    if (typeof t.id !== "string" || (kind !== "point" && kind !== "spot") || !(range > 0)) continue;
    const world = placed.get(t.id);
    const x = world ? Number(world[0]) : Number(t.components?.Transform?.x ?? 0);
    const z = world ? Number(world[2]) : Number(t.components?.Transform?.z ?? 0);
    if (Number.isFinite(x) && Number.isFinite(z)) out.push({ id: t.id, name: t.name ?? t.id, x, z, range });
  }
  return out;
}

const LIGHTS = JSON.stringify({
  with: ["Light"],
  fields: ["Light.kind", "Light.range", "Transform.x", "Transform.z"],
});

/** The lights of the game that reach somewhere, as the engine has them now; none when it does not say. */
export async function readPools(
  entities: readonly { id: string; placed?: { at?: (number | null)[] } | null }[],
): Promise<Pool[]> {
  const where = new Map(entities.flatMap((e) => (e.placed?.at?.length === 3 ? [[e.id, e.placed.at] as const] : [])));
  try {
    return poolsOf(JSON.parse(await call(commands.engineRead("world.query", LIGHTS))), where);
  } catch {
    return [];
  }
}

export function TopView({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const tx = useTx();
  const eye = useOwnEye((s) => s.eye);
  const playing = useStudio((s) => s.playing);
  const entities = useStudio((s) => s.entities);
  const placed = usePlaced(stage, pic);
  const top = !playing && flatOf(eye) === "top" && !!eye?.ortho;
  // The lights, kept with the things they were asked for.
  const [read, setRead] = useState<{ of: typeof entities; pools: Pool[] } | null>(null);
  useEffect(() => {
    if (!top) return;
    let live = true;
    void readPools(entities).then((pools) => live && setRead({ of: entities, pools }));
    return () => {
      live = false;
    };
  }, [top, entities]);
  const pools = read?.of === entities ? read.pools : [];
  if (!top || !eye || !placed || !placed.height) return null;
  const shows = topShows(eye, placed.width / placed.height);
  const perMetre = placed.height / eye.ortho!;
  const at = (x: number, z: number): [number, number] => [
    placed.left + (x - shows.left) * perMetre,
    placed.top + (z - shows.top) * perMetre,
  ];
  return (
    <>
      <Rulers stage={stage} pic={pic} picked={null} of={shows} sideAxis={tx("The world's z")} />
      <svg
        className={styles.pools}
        width={placed.stageWidth}
        height={placed.stageHeight}
        aria-label={tx("Where each light reaches")}
        role="img"
        data-testid="studio-top-pools"
      >
        {pools.map((pool) => {
          const [cx, cy] = at(pool.x, pool.z);
          return (
            <g key={pool.id} data-light={pool.id}>
              <circle className={styles.reach} cx={cx} cy={cy} r={pool.range * perMetre} />
              <circle className={styles.mark} cx={cx} cy={cy} r={3.5} />
              <title>{tx`${pool.name} lights ${pool.range} m around`}</title>
            </g>
          );
        })}
      </svg>
    </>
  );
}
