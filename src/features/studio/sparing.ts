/**
 * A read of the engine that may be long, asked no more often than a share of the time allows:
 * it is timed each time it runs, and is due again once `times` as long as it last took has
 * passed since it ended. A read that takes under 5 ms is always due; one that takes 400 ms at
 * a twentieth is due every eight seconds. So what the editor
 * reads beside the picture costs a small game nothing and a large one a fixed share, with no
 * size at which anything is switched off.
 */
export interface Sparing {
  /** Whether `times` its last cost has passed since it last ended. */
  due(times: number): boolean;
  /** Runs the read and times it. */
  run<T>(read: () => Promise<T>): Promise<T>;
  /** How long it last took, in milliseconds. */
  cost(): number;
}

/** A read that took less than this is always due: asked twice a second it is under a hundredth of the time. */
export const FREE_MS = 5;

export function sparing(now: () => number = () => performance.now()): Sparing {
  let ended = -Infinity;
  let cost = 0;
  return {
    due: (times) => cost < FREE_MS || now() - ended >= cost * times,
    cost: () => cost,
    async run(read) {
      const began = now();
      try {
        return await read();
      } finally {
        ended = now();
        cost = ended - began;
      }
    },
  };
}
