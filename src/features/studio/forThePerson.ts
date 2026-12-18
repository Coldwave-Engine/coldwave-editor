/**
 * Files the editor writes on the person's behalf (a test saved from a recorded run). Until they
 * are written and kept they are not a change on trial: the trial waits for the writing, and is
 * asked for again once it is done (trial.ts listens).
 */

let writing: Promise<unknown> | null = null;
const done = new Set<() => void>();

/** Runs `work`, which writes files for the person. */
export async function writingForThePerson<T>(work: Promise<T>): Promise<T> {
  writing = work;
  try {
    return await work;
  } finally {
    if (writing === work) writing = null;
    for (const listener of done) listener();
  }
}

/** Resolves once nothing is being written for the person. */
export async function writtenForThePerson(): Promise<void> {
  // oxlint-disable-next-line no-await-in-loop -- waits until no write is under way; a finished write may have queued the next
  while (writing) await writing.catch(() => null);
}

/** Calls `listener` each time writing for the person ends. */
export function onWrittenForThePerson(listener: () => void): () => void {
  done.add(listener);
  return () => done.delete(listener);
}
