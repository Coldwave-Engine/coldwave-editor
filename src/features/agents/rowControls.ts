/**
 * What the composer's row shows for an agent, from the settings the agent reports: its
 * model, its effort, the model's own parameters, and one mode. Pure.
 *
 * The mode is one list in plain words. An agent may report it as up to three settings (a
 * permission mode, a plan switch, an approve-everything switch); each word here sets all
 * of them, so the three are never shown apart. A setting the agent does not report is
 * absent from the list, and with none of them there is no mode at all.
 */
import type { AgentConfigOption } from "@/bindings";
import { modelConfigOptions } from "./composerModel";
import { useSharedHands } from "./sharedHands";

type Value = AgentConfigOption["values"][number];

export interface ModeChoice {
  id: string;
  /** English: one of the plain names below, or the agent's own name for a mode we do not know. */
  label: string;
  /** The label is the agent's own wording, shown as written. */
  verbatim?: boolean;
  /** The name in the row itself, where the whole name would crowd it; the menu says the whole one. */
  short?: string;
  /** What the mode does: the agent's own sentence, or ours for the mode that never asks. */
  detail?: string;
  /** The agent edits and runs without asking: chosen only after a yes, once in each project. */
  risky?: boolean;
  /** The settings to change for this choice, in order; only those that differ from now. */
  set: [option: string, value: string][];
}

export interface ModeControl {
  choices: ModeChoice[];
  /** The id of the choice in force, or null when the agent runs a mode it did not list. */
  current: string | null;
}

export interface RowControls {
  model: AgentConfigOption | null;
  effort: AgentConfigOption | null;
  /** What belongs to the model besides its effort (context size, fast): each its own control. */
  params: AgentConfigOption[];
  mode: ModeControl | null;
}

export const ASKS = "Asks first";
/** Edits without asking; in a game every change is on trial, so that is the mode's name. */
export const EDITS = "On trial";
export const PLANS = "Plans only";
export const NEVER = "Never asks";
const UNATTENDED = "Works unattended";
/** What never asking means, whichever agent it is: said in our words, not left to the agent's. */
export const NEVER_DETAIL =
  "Changes and runs anything without asking, outside this game too. Changes in the game still wait for your Keep.";

/** The names too long for the row, and what the row says instead. */
const SHORT: Record<string, string> = {
  "As Codex is set up": "Default",
  "Edits and runs freely": "Edits and runs",
  "Decides when to ask": "Decides",
  [UNATTENDED]: "Unattended",
};

/**
 * The plain name of each mode of the agents built in, by what the mode does (the agent's
 * own description is quoted beside each):
 *   claude  default "Ask before edits and commands", acceptEdits "Edit files without asking",
 *           auto "Claude decides what needs asking", bypassPermissions "Never ask"
 *   codex   read-only "asks before editing or running anything that writes",
 *           ask "Edits in the workspace; asks before running commands it doesn't trust",
 *           auto "Edits and runs commands in the workspace; asks to go beyond it",
 *           full-access "Edits and runs anything … without asking",
 *           configured "Uses the permissions configured by Codex"
 *   copilot agent (every tool request is asked for unless Allow All is on),
 *           autopilot "enables allow-all and runs until task completion"
 */
const NAMED: Record<string, Record<string, string>> = {
  claude: {
    default: ASKS,
    acceptEdits: EDITS,
    plan: PLANS,
    auto: "Decides when to ask",
    bypassPermissions: NEVER,
  },
  codex: {
    "read-only": ASKS,
    ask: EDITS,
    auto: "Edits and runs freely",
    "full-access": NEVER,
    configured: "As Codex is set up",
  },
  copilot: { agent: ASKS, plan: PLANS, autopilot: UNATTENDED },
};

/**
 * What each mode of the agents built in really does in a game, in the frame's words where they
 * are true for that agent and in words true for it where they are not (agents frame 3). A game's
 * trial holds every file of the game's folder until the person keeps it; it does not hold files
 * outside the folder or what a command sends off the computer, and a write to the running game
 * changes no file (it is not hidden either: the engine lists every one, session.writes, and the
 * hands' marks show them). Claude, from its documentation:
 *   default            asks before a change and before a command (but a short set that only
 *                      reads); asks before a write outside the working folder
 *   acceptEdits        changes files in the working folder without asking, and a few file
 *                      commands there (mkdir, touch, rm, rmdir, mv, cp, sed); asks before other
 *                      commands and before a write outside the working folder
 *   plan               reads; changes nothing until the plan is approved
 *   auto               a classifier decides what to ask, outside the folder too
 *   bypassPermissions  asks nothing, inside or outside the folder; an explicit ask rule and
 *                      the removal of a critical path still ask (per the agent's own
 *                      documentation; not verified by us), and nothing here relies on it
 * Codex, from its own words for its modes:
 *   read-only          asks before anything that writes; commands that only read run
 *   ask                edits the workspace without asking; asks before commands it does not trust
 *   auto               edits and runs commands in the workspace; asks to go beyond it
 *   full-access        asks nothing
 * Copilot: agent asks before every tool; plan and autopilot keep Copilot's own words.
 */
const ASKS_SAYS = "Asks before each change and each command.";
/**
 * What planning really does: the agent's own plan mode writes no file, and in the running game
 * its hand joins by a token of its own (ide-engine join.rs, the engine's `session.token`),
 * which the engine holds to reads on every connection that came by it, open or made later,
 * until the person picks another mode (E0447). The session's own file stays with the editor.
 * So it changes nothing, the game included.
 */
const PLANS_SAYS = "Reads the game and plans. Changes nothing.";
/**
 * With an engine from before a token per hand, no more than stays true: its hand joins
 * read-only, but the agent runs as this user, so a tool its plan mode does not hold could still
 * reach the session's writable join file (studio/sharedHands.ts says which engine is in use).
 */
const PLANS_SHARED_SAYS = "Reads the game and plans. The game refuses its changes.";
const NEVER_SAYS = "Changes and runs anything without asking. Changes in the game still wait for your Keep.";
const TRUE: Record<string, Record<string, string>> = {
  claude: {
    "mode:default": ASKS_SAYS,
    "mode:acceptEdits": "Nothing in the game's folder changes for good until you keep it. Asks before commands.",
    "mode:plan": PLANS_SAYS,
    "mode:bypassPermissions": NEVER_SAYS,
  },
  codex: {
    "mode:read-only": "Asks before each change and each command that writes.",
    "mode:ask":
      "Nothing in the game's folder changes for good until you keep it. Asks before commands it does not trust.",
    "mode:auto":
      "Changes and runs commands in the game without asking; asks to go beyond it. Nothing in the game's folder changes for good until you keep it.",
    "mode:full-access": NEVER_SAYS,
  },
  copilot: { "mode:agent": ASKS_SAYS },
};

/** Where a mode stands in the list: the frame's four in its order, the agent's others between. */
const rank = (label: string) =>
  label === PLANS ? 0 : label === ASKS ? 1 : label === EDITS ? 2 : label === NEVER ? 4 : 3;

/** A mode id without its URL-like prefix or punctuation: `…/session-modes#auto_edit` is `autoedit`. */
const bare = (value: string) =>
  value
    .toLowerCase()
    .split(/[#/]/)
    .at(-1)!
    .replace(/[^a-z]/g, "");

/** The plain name of a mode of an agent we know only by what it reports, or null to keep its own. */
function commonName(value: string): string | null {
  const id = bare(value);
  if (id.includes("plan") || id === "architect") return PLANS;
  if (id.includes("bypass") || id === "yolo" || id.includes("fullaccess") || id === "dangerous") return NEVER;
  if (id === "default") return ASKS;
  if (id === "acceptedits" || id === "autoedit") return EDITS;
  return null;
}

const plainName = (provider: string, value: string) => NAMED[provider]?.[value] ?? commonName(value);

/**
 * How a mode stands to the approve-everything switch: `passive` changes nothing, so the
 * switch has no say; `free` does not ask whatever the switch says; `asks` is the rest.
 */
type Standing = "passive" | "free" | "asks";

function standing(provider: string, value: string, label: string | null): Standing {
  if (label === PLANS) return "passive";
  if (label === NEVER || label === UNATTENDED) return "free";
  // Read-only modes of agents we do not know by name (Cursor's Ask answers and edits nothing).
  if (!NAMED[provider] && /^(ask|chat|readonly)$/.test(bare(value))) return "passive";
  return "asks";
}

/** The approve-everything setting: an on/off permissions option, or an approval policy with a bypass. */
function approveAll(config: readonly AgentConfigOption[]): { option: AgentConfigOption; on: Value; off: Value } | null {
  for (const option of config) {
    if (option.category === "permissions") {
      const on = option.values.find((v) => /^(on|true)$/i.test(v.value));
      const off = option.values.find((v) => /^(off|false)$/i.test(v.value));
      if (on && off) return { option, on, off };
    }
    if (option.category === "approval") {
      const on = option.values.find((v) => /bypass/i.test(v.value));
      const off = option.values.find((v) => v.value === "ask") ?? option.values.find((v) => v !== on);
      if (on && off) return { option, on, off };
    }
  }
  return null;
}

/** The plan switch: a collaboration mode with `plan` and a value that is not. */
function planSwitch(config: readonly AgentConfigOption[]): { option: AgentConfigOption; on: Value; off: Value } | null {
  const option = config.find((o) => o.category === "collaboration_mode");
  const on = option?.values.find((v) => v.value === "plan");
  const off = option?.values.find((v) => v.value === "default") ?? option?.values.find((v) => v !== on);
  return option && on && off ? { option, on, off } : null;
}

export function modeControl(
  provider: string,
  config: readonly AgentConfigOption[],
  values: Record<string, string> = {},
): ModeControl | null {
  const now = (o: AgentConfigOption) => values[o.id] ?? o.current ?? null;
  const primary = config.find((o) => o.category === "mode" && o.values.length > 0) ?? null;
  const plan = planSwitch(config);
  const all = approveAll(config);
  if (!primary && !plan && !all) return null;

  const used = new Set<string>();
  const named = (plain: string | null, own: string): Pick<ModeChoice, "label" | "verbatim" | "short"> => {
    // Two modes never share a name: the second keeps the agent's own.
    if (plain && !used.has(plain)) {
      used.add(plain);
      return { label: plain, ...(SHORT[plain] && { short: SHORT[plain] }) };
    }
    used.add(own);
    return { label: own, verbatim: true };
  };
  const changes = (set: [AgentConfigOption, string][]): ModeChoice["set"] =>
    set.filter(([o, v]) => now(o) !== v).map(([o, v]) => [o.id, v]);
  const planOff: [AgentConfigOption, string][] = plan ? [[plan.option, plan.off.value]] : [];

  const modes = (primary?.values ?? []).map((v) => {
    const plain = plainName(provider, v.value);
    return { value: v, plain, stands: standing(provider, v.value, plain) };
  });
  const choices: ModeChoice[] = modes.map(({ value, plain, stands }) => ({
    id: `mode:${value.value}`,
    ...named(plain, value.name),
    detail: plain === NEVER ? NEVER_DETAIL : (value.description ?? undefined),
    ...(stands === "free" && { risky: true }),
    set: changes([
      [primary!, value.value],
      ...planOff,
      // A mode that asks is that mode only with approve-everything off.
      ...(all && stands === "asks" ? ([[all.option, all.off.value]] as [AgentConfigOption, string][]) : []),
    ]),
  }));
  if (!primary && all) {
    choices.push({
      id: "asks",
      ...named(ASKS, all.off.name),
      detail: all.off.description ?? undefined,
      set: changes([[all.option, all.off.value], ...planOff]),
    });
  }
  if (!primary && !all && plan) {
    // Only a plan switch: not planning keeps the agent's own word for it.
    choices.push({
      id: "default",
      ...named(null, plan.off.name),
      detail: plan.off.description ?? undefined,
      set: changes(planOff),
    });
  }
  if (plan) {
    choices.push({
      id: "plan",
      ...named(PLANS, plan.on.name),
      detail: plan.on.description ?? undefined,
      set: changes([[plan.option, plan.on.value]]),
    });
  }
  const mode = modes.find((m) => m.value.value === (primary ? now(primary) : null));
  if (all) {
    // Approve-everything acts through a mode that would otherwise ask.
    const asking = mode?.stands === "asks" ? null : modes.find((m) => m.stands === "asks");
    choices.push({
      id: "never",
      ...named(NEVER, all.option.name),
      detail: NEVER_DETAIL,
      risky: true,
      set: changes([
        ...(primary && asking ? ([[primary, asking.value.value]] as [AgentConfigOption, string][]) : []),
        ...planOff,
        [all.option, all.on.value],
      ]),
    });
  }

  const shared = useSharedHands.getState().shared;
  for (const choice of choices) {
    const said = TRUE[provider]?.[choice.id];
    choice.detail = (said === PLANS_SAYS && shared ? PLANS_SHARED_SAYS : said) ?? choice.detail;
  }
  // The frame's order: plans, asks, on trial, never; an agent's other modes after the one
  // they are nearest to, in the agent's own order.
  choices.sort((a, b) => rank(a.label) - rank(b.label));

  let current: string | null;
  if (plan && now(plan.option) === plan.on.value) current = "plan";
  else if (mode && mode.stands !== "asks") current = `mode:${mode.value.value}`;
  else if (all && now(all.option) === all.on.value) current = "never";
  else if (primary) current = mode ? `mode:${mode.value.value}` : null;
  else current = all ? "asks" : "default";
  return { choices, current };
}

/** The controls of the composer's row, in reading order after the agent: model, effort, mode. */
export function rowControls(
  provider: string,
  config: readonly AgentConfigOption[],
  values: Record<string, string> = {},
): RowControls {
  const effort = config.find((o) => o.category === "thought_level" && o.values.length > 0) ?? null;
  return {
    model: config.find((o) => o.category === "model") ?? null,
    effort,
    params: modelConfigOptions(config).filter((o) => o !== effort && o.values.length > 0),
    mode: modeControl(provider, config, values),
  };
}

/** One of the row's words: `verbatim` is the agent's own wording, shown as written, never translated. */
export interface RowWord {
  text: string;
  verbatim: boolean;
}

/**
 * What the row says of an agent while every control is closed, in the row's order: the model's
 * name, the effort's, the mode's (its short name where it has one). The one place those words
 * are chosen for a row that only says them, the start screen's, so a mode is never named there
 * in the agent's words ("Bypass permissions") and here in ours ("Never asks").
 */
export function rowWords(
  provider: string,
  config: readonly AgentConfigOption[],
  values: Record<string, string> = {},
): RowWord[] {
  const { model, effort, mode } = rowControls(provider, config, values);
  const named = (o: AgentConfigOption | null) =>
    o?.values.find((v) => v.value === (values[o.id] ?? o.current ?? null))?.name;
  const choice = mode?.choices.find((c) => c.id === mode.current);
  const [modelName, effortName] = [named(model), named(effort)];
  return [
    ...(modelName ? [{ text: modelName, verbatim: true }] : []),
    ...(effortName ? [{ text: effortName, verbatim: false }] : []),
    ...(choice ? [{ text: choice.short ?? choice.label, verbatim: !!choice.verbatim }] : []),
  ];
}

/** A long list is searched; a short one is read. */
export const SEARCH_FROM = 9;

/**
 * The mode after the one in force, for the key that changes it while writing. A mode that
 * never asks is passed over until it has been allowed.
 */
/**
 * What the engine is told of an agent's mode (`frost mcp --mode`, `session.mode`): "plan" holds it
 * to reading the game (the engine refuses its writes), the others are the engine's labels for
 * what the agent may do. The frame's four map to their own; an agent's other modes by what they
 * do: one that changes nothing plans, one that never asks is free, the rest ask.
 */
export type EngineMode = "plan" | "ask" | "trial" | "free";

export function engineMode(provider: string, config: readonly AgentConfigOption[]): EngineMode {
  const mode = modeControl(provider, config);
  const choice = mode?.choices.find((c) => c.id === mode.current);
  if (!choice) return "ask";
  if (choice.label === PLANS) return "plan";
  if (choice.label === EDITS) return "trial";
  if (choice.label === NEVER || choice.risky) return "free";
  return "ask";
}

export function nextMode(mode: ModeControl, risky: boolean): ModeChoice | null {
  const from = mode.choices.findIndex((c) => c.id === mode.current);
  for (let step = 1; step <= mode.choices.length; step++) {
    const choice = mode.choices[(from + step + mode.choices.length) % mode.choices.length]!;
    if (choice.id === mode.current) return null;
    if (risky || !choice.risky) return choice;
  }
  return null;
}
