/**
 * With the game's moment, what the window knows of its agents, for the start screen to say as the
 * game was left (platform/gameNotes.ts): the change on trial (whose, as changeBy.ts names it; its
 * files and their line counts, the engine's `trialCounts`) and the things the agents' hands are
 * on (hands.ts, as the picture names them) with where each is drawn (boxes.ts). What the window
 * does not know is left out.
 */
import { useAgents } from "@/features/agents/store";
import type { EngineCopy, EngineLanding, EngineTest } from "@/bindings";
import { gameNotes, keepGameNotes, type GameRecord, type KeptHold, type KeptTrialFile } from "@/platform/gameNotes";
import { drawnIn } from "./boxes";
import { changeBy } from "./changeBy";
import { trialCounts } from "./door";
import { heldThings, useHandWrites } from "./hands";
import { useCopies } from "./copies";
import { useGameTest } from "./gameTest";
import { boxOnPicture } from "./model";
import { useParty } from "./party";
import { useStudio } from "./store";
import { useTrial } from "./trial";

/** The files of a change on trial said on the landing; the rest are counted, not named. */
const FILES = 2;

/** Keeps the notes of the game in folder `root` (the project file's folder). */
export async function keepNotes(root: string): Promise<void> {
  const { picture, entities } = useStudio.getState();
  const hands = useParty.getState().hands;
  const writes = useHandWrites.getState().writes;
  const { tasks, entries } = useAgents.getState();
  const changes = useTrial.getState().changes;

  const holds: KeptHold[] = [];
  if (hands && writes && picture) {
    const held = heldThings(hands, writes, (task) => tasks.get(task)?.status).filter((t) => t.mark !== "earlier");
    if (held.length) {
      const drawn = await drawnIn(picture).catch(() => []);
      for (const thing of held) {
        const entity = entities.find((e) => e.name === thing.name) ?? entities.find((e) => e.id === thing.name);
        const box = entity && drawn.find((b) => b.id === entity.id);
        if (!entity || !box) continue;
        const spot = boxOnPicture(box, picture);
        holds.push({
          who: thing.who,
          thing: entity.name || thing.name,
          mark: thing.mark === "now" ? "now" : "changed",
          tone: thing.tone,
          left: spot.left,
          top: spot.top,
        });
      }
    }
  }

  let trial: KeptTrialFile[] = [];
  let trialBy: string | null = null;
  if (changes.length) {
    const counts = await trialCounts().catch(() => []);
    trial = changes.slice(0, FILES).map((c) => {
      const count = counts.find((n) => n.path === c.path);
      return { path: c.path, added: count?.added ?? null, removed: count?.removed ?? null };
    });
    trialBy = changeBy(changes[0]!.path, `${root}/${changes[0]!.path}`, hands, writes, entries)?.who ?? null;
  }
  const records = gameRecords(
    useCopies.getState().copies ?? [],
    useCopies.getState().log,
    useGameTest.getState().result,
    gameNotes(root)?.records ?? [],
    Date.now(),
  );
  keepGameNotes(root, { trialBy, trial, holds, records, at: Date.now() });
}

/** The newest records kept of a game: enough for a digest, not a history. */
const RECORDS = 24;

/**
 * The engine's records the window holds, as `frost records` will answer them: each
 * landing of the line (landed, or held: a verdict), each copy's last test (proved, or rejected),
 * and the game's own test when it fails, since when it was first seen failing here. A
 * re-baseline held for the person and a trade to approve are not records the window holds yet.
 */
export function gameRecords(
  copies: readonly EngineCopy[],
  log: readonly EngineLanding[],
  test: EngineTest | null,
  before: readonly GameRecord[],
  now: number,
): GameRecord[] {
  const records: GameRecord[] = [];
  for (const entry of log) {
    const base = {
      at: entry.at ? entry.at * 1000 : null,
      who: entry.who ?? null,
      copy: entry.copy,
      step: entry.first?.find((f) => f.step != null)?.step ?? null,
      file: entry.files?.[0]?.path ?? null,
      says: entry.line ?? null,
      n: entry.n,
    };
    records.push(
      entry.verdict === "held" ? { kind: "verdict", verdict: "held", ...base } : { kind: "landed", ...base },
    );
  }
  for (const copy of copies) {
    const tested = copy.test;
    if (!tested || tested.passes == null) continue;
    // A test older than the copy's last change says nothing of it now.
    if (tested.n != null && copy.last_change?.n != null && tested.n < copy.last_change.n) continue;
    const n = tested.n ?? null;
    const was = before.find((r) => r.kind === "verdict" && r.copy === copy.copy && r.n === n);
    records.push({
      kind: "verdict",
      verdict: tested.passes ? "proved" : "rejected",
      at: was?.at ?? now,
      who: copy.who ?? null,
      copy: copy.copy,
      step: tested.first?.find((f) => f.step != null)?.step ?? null,
      file: copy.files?.[0]?.path ?? null,
      says: tested.line ?? null,
      n,
    });
  }
  if (test && !test.passed && test.failed > 0) {
    // Failing since it was first seen failing here, at the same step.
    const was = before.find((r) => r.kind === "failingSince" && r.step === (test.step ?? null));
    records.push({
      kind: "failingSince",
      at: was?.at ?? now,
      who: null,
      copy: null,
      step: test.step ?? null,
      file: test.run,
      says: test.line || null,
      n: null,
    });
  }
  return records.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, RECORDS);
}
