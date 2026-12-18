/**
 * What of the running game can ride along with what a person says to an agent: a thing, the
 * moment the game is at, the error it stopped on, the picture on screen. Offered through
 * upstream's own mechanism (typed after `@` or `#` in the one composer, shown there as a
 * removable tag), and each carries the real data, not only its name.
 */
import { editorsFor } from "@/editor/api";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import {
  AgentContextUnavailableError,
  type AgentContextCandidate,
  type AgentContextImageArtifact,
} from "@/workbench/agentContext";
import { appendAgentContextToDraft, registerAgentContextProvider } from "@/workbench/contributions";
import { shownCanvas } from "./frames";
import { groupThings } from "./groups";
import { lineInScene } from "./source";
import { stopOf } from "./stop";
import { useStudio } from "./store";
import { projectPath } from "./model";
import { clock, STEPS_PER_SECOND } from "./time";

export const GAME_CONTEXT = "coldwave.game";
/** The most of one thing's data that goes along: a thing with a long text stays a thing. */
const TEXT_LIMIT = 12_000;
/** Candidates offered at once. */
const OFFERED = 24;

const gone = () => new AgentContextUnavailableError(tx("That is no longer in the running game. Point at it again."));
/** A tag is one word in the message: `@Crawler-2`. */
const token = (label: string) => `@${label.replace(/[^\p{L}\p{N}.:]+/gu, "-").replace(/^-|-$/g, "")}`;

/** Every thing by the name the list gives it: "Hero", "Crawlers · 2". */
function things(): { id: string; label: string }[] {
  const { entities, hints, images, places } = useStudio.getState();
  return groupThings(entities, hints, images, places).flatMap((row) =>
    row.kind === "thing"
      ? [{ id: row.id, label: row.label }]
      : row.members.map((member) => ({ id: member.id, label: `${row.label} · ${member.label}` })),
  );
}

export function gameCandidates(query: string): AgentContextCandidate[] {
  const state = useStudio.getState();
  if (state.phase !== "ready" && !stopOf(state)) return [];
  const at = clock(state.step);
  const fixed: AgentContextCandidate[] = [
    { id: `moment:${state.step}`, label: tx`at ${at}`, description: tx("The moment the game is at") },
    { id: `frame:${state.step}`, label: tx("This frame"), description: tx("The picture on screen, as an image") },
  ];
  const stop = stopOf(state);
  if (stop) fixed.unshift({ id: "stop", label: tx("The error"), description: stop.message.slice(0, 120) });
  const all = [
    ...fixed,
    ...things().map((thing) => ({
      id: `thing:${thing.id}`,
      label: thing.label,
      description: tx("A thing in the game"),
    })),
  ];
  const wanted = query.trim().toLowerCase();
  return all.filter((c) => !wanted || c.label.toLowerCase().includes(wanted)).slice(0, OFFERED);
}

async function thingText(id: string, label: string): Promise<string> {
  const { entities, project, scene, step } = useStudio.getState();
  const entity = entities.find((e) => e.id === id);
  if (!entity) throw gone();
  const components = await call(commands.engineEntity(id)).catch(() => null);
  if (!components) throw gone();
  let written: { file: string; line: number } | null = null;
  const file = project && scene && entity.name ? projectPath(project, scene) : null;
  if (file && scene && entity.name) {
    const text = await call(commands.fsReadText(file)).catch(() => null);
    const line = text === null ? null : lineInScene(text, entity.name);
    if (line !== null) written = { file: scene, line: line + 1 };
  }
  return JSON.stringify(
    {
      source: "The running game",
      thing: label,
      entity: id,
      name: entity.name,
      writtenAt: written ?? "made by a script while the game runs; no table in the scene file",
      atStep: step,
      components: Object.fromEntries(
        components.map((c) => [c.component, Object.fromEntries(c.fields.map((f) => [f.name, f.value.value]))]),
      ),
    },
    null,
    2,
  ).slice(0, TEXT_LIMIT);
}

/**
 * Lines of a file of the game, pointed at from Code (⌘L): `file:12` or `file:12-14`, the file as
 * the game names it. Their text as the editor has it (else as the file is), and the step.
 */
async function linesText(said: string): Promise<{ label: string; token: string; text: string }> {
  const cut = said.lastIndexOf(":");
  const file = said.slice(0, cut);
  const [from, to = from] = said
    .slice(cut + 1)
    .split("-")
    .map(Number);
  const { project, step } = useStudio.getState();
  if (cut <= 0 || !project || !Number.isInteger(from) || !Number.isInteger(to) || from! < 1 || to! < from!)
    throw gone();
  const path = projectPath(project, file);
  if (!path) throw gone();
  const open = editorsFor(path)[0]?.view.state.doc.toString();
  const text = open ?? (await call(commands.fsReadText(path)).catch(() => null));
  const lines = text?.split("\n").slice(from! - 1, to);
  if (!lines || lines.length === 0) throw gone();
  const label = from === to ? `${file}:${from}` : `${file}:${from}-${to}`;
  return {
    label,
    token: `@${label}`,
    text: JSON.stringify(
      {
        source: "The game's text, as the editor has it",
        file,
        lines: { from, to },
        text: lines.join("\n"),
        atStep: step,
      },
      null,
      2,
    ).slice(0, TEXT_LIMIT),
  };
}

function framePicture(): AgentContextImageArtifact {
  const canvas = shownCanvas();
  const url = canvas?.toDataURL("image/png") ?? "";
  const data = url.slice(url.indexOf(",") + 1);
  if (!canvas || !data) throw gone();
  return { kind: "image", mimeType: "image/png", data, name: "frame.png" };
}

/**
 * What the engine or the editor said about a detection (a proof, a profile's summary, a check's
 * problem), kept so a tag can carry it to the agent: `said:N`, its label and its words.
 */
const said = new Map<string, { label: string; text: string }>();
let saidCount = 0;
export function noteSaid(label: string, text: string): string {
  const id = `said:${++saidCount}`;
  said.set(id, { label, text: text.slice(0, TEXT_LIMIT) });
  return id;
}

export async function resolveGameContext(id: string) {
  const state = useStudio.getState();
  const [kind, rest = ""] = [
    id.slice(0, id.indexOf(":") < 0 ? id.length : id.indexOf(":")),
    id.slice(id.indexOf(":") + 1),
  ];
  const base = { id, kind: "context" as const };
  if (kind === "line") return { ...base, ...(await linesText(rest)) };
  if (kind === "said") {
    const kept = said.get(id);
    if (!kept) throw gone();
    return { ...base, label: kept.label, token: token(kept.label), text: kept.text };
  }
  if (kind === "thing") {
    const label = things().find((thing) => thing.id === rest)?.label;
    if (!label) throw gone();
    return { ...base, label, token: token(label), text: await thingText(rest, label) };
  }
  if (kind === "moment" || kind === "frame") {
    const step = Number(rest);
    if (!Number.isInteger(step) || step < 0) throw gone();
    const at = clock(step);
    const text = JSON.stringify(
      { source: "The running game", step, time: at, stepsASecond: STEPS_PER_SECOND },
      null,
      2,
    );
    if (kind === "moment") return { ...base, label: tx`at ${at}`, token: `@at-${at}`, text };
    // The picture is the one on screen now; it is only this frame while the game stands there.
    if (state.step !== step && !state.playing) throw gone();
    return { ...base, label: tx("This frame"), token: `@frame-${at}`, text, artifacts: [framePicture()] };
  }
  const stop = stopOf(state);
  if (id !== "stop" || !stop) throw gone();
  const text = JSON.stringify(
    {
      source: "The running game",
      stopped: stop.when,
      file: stop.name,
      line: stop.line === null ? null : stop.line + 1,
      code: stop.code,
      message: stop.message,
      atStep: state.step,
    },
    null,
    2,
  );
  return { ...base, label: tx("The error"), token: "@the-error", text };
}

export function installGameContext(): () => void {
  return registerAgentContextProvider({
    id: GAME_CONTEXT,
    label: tx("Game"),
    triggers: ["@", "#"],
    search: async (query) => gameCandidates(query),
    resolve: (id) => resolveGameContext(id),
  });
}

/** What a message written now is about: the error of a stopped game, else the pick and the moment. */
export function aboutNow(): { providerId: string; id: string }[] {
  const state = useStudio.getState();
  const tag = (id: string) => ({ providerId: GAME_CONTEXT, id });
  if (stopOf(state)) return [tag("stop")];
  if (state.phase !== "ready") return [];
  return [
    ...(state.selection ? [tag(`thing:${state.selection}`)] : []),
    ...(state.playing ? [] : [tag(`moment:${state.step}`)]),
  ];
}

/** Puts tags in the composer: the picked thing and, for a paused game, its moment. */
export async function tagPicked(): Promise<boolean> {
  const references = aboutNow();
  if (references.length === 0) return false;
  await appendAgentContextToDraft({ text: "", references });
  return true;
}
