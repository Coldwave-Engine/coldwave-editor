/**
 * The Coldwave engine's settings as features consume them: every field present and in
 * range. They live in the settings' plugin map under `ENGINE_SETTINGS_ID`
 * (`plugins.coldwave-engine.frostPath`), so they need no section of their own.
 */
import { tx } from "./i18n";
import { useProject } from "./project";

export const ENGINE_SETTINGS_ID = "coldwave-engine";
export const ENGINE_SETTINGS_KEY = `plugins.${ENGINE_SETTINGS_ID}`;
export const DEFAULT_FRAME_RATE = 60;
/**
 * The name the editor's agents go by in a game, until the person writes another in the project's
 * settings (`agentName`). A stand-in: the maintainers have not chosen the name. The harness and
 * model are always said beside it (studio/agentWho.ts).
 */
export const AGENT_NAME = "Frost";
/** The longest name kept, with room for the number that tells two conversations apart (" 12"). */
const AGENT_NAME_LONGEST = 60;
/** Where new games go when the setting is empty. */
export const DEFAULT_GAMES_FOLDER = "~/Documents/Coldwave";

export interface EngineSettings {
  /** Path of the engine (`frost`); empty uses the one that came with the app, then the others the backend tries. */
  frostPath: string;
  /** Pictures a second the Display asks for while the game plays (1 to 60). */
  frameRate: number;
  /** Start the game when a Coldwave project opens. */
  startOnOpen: boolean;
  /** The folder new games are made in; empty is `DEFAULT_GAMES_FOLDER`. A leading `~` is the home folder. */
  gamesFolder: string;
  /**
   * Where the start screen asks for the game you want: "landing" (the default, the drawn
   * landing), the composer at the foot of the finished games' column; "focused",
   * a short field over the game in front that hands over to the panel where a game's
   * conversation stands once the agent starts; "panel", that full-height panel at the right.
   */
  startComposer: StartComposerPlace;
  /** The name the editor's agents go by in a game: `AGENT_NAME` unless the person wrote another. */
  agentName: string;
}

/**
 * "sidebar" and "creative" are the focused field in two looks tried before the landing was chosen: a
 * slim list of games at the left with the field floating over the picked game, edge to edge; or
 * no boxes at all, the field a soft lit surface and the finished games a fan of cards.
 */
export type StartComposerPlace = "landing" | "panel" | "focused" | "sidebar" | "creative";
const PLACES: readonly StartComposerPlace[] = ["landing", "panel", "focused", "sidebar", "creative"];
export const DEFAULT_START_COMPOSER: StartComposerPlace = "landing";

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  frostPath: "",
  frameRate: DEFAULT_FRAME_RATE,
  startOnOpen: true,
  gamesFolder: "",
  startComposer: DEFAULT_START_COMPOSER,
  agentName: AGENT_NAME,
};

/** A name as the engine takes it for a hand: one line, trimmed, not an option; else `AGENT_NAME`. */
function agentNameOf(raw: unknown): string {
  if (typeof raw !== "string") return AGENT_NAME;
  // eslint-disable-next-line no-control-regex
  const name = [...raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim()].slice(0, AGENT_NAME_LONGEST).join("").trim();
  return name && !name.startsWith("-") ? name : AGENT_NAME;
}

export function engineSettings(raw: { [key in string]: unknown } | null | undefined): EngineSettings {
  const rate = raw?.frameRate;
  return {
    frostPath: typeof raw?.frostPath === "string" ? raw.frostPath.trim() : "",
    frameRate:
      typeof rate === "number" && Number.isFinite(rate)
        ? Math.min(60, Math.max(1, Math.round(rate)))
        : DEFAULT_FRAME_RATE,
    startOnOpen: typeof raw?.startOnOpen === "boolean" ? raw.startOnOpen : true,
    gamesFolder: typeof raw?.gamesFolder === "string" ? raw.gamesFolder.trim() : "",
    startComposer: PLACES.find((place) => place === raw?.startComposer) ?? DEFAULT_START_COMPOSER,
    agentName: agentNameOf(raw?.agentName),
  };
}

/** The games folder as a full path: the setting or the default, with a leading `~` replaced by `home`. */
export function gamesFolder(settings: Pick<EngineSettings, "gamesFolder">, home: string | null): string {
  const set = settings.gamesFolder || DEFAULT_GAMES_FOLDER;
  const folder = set.replace(/[\\/]+$/, "") || set;
  if (!home || !/^~(?=$|[\\/])/.test(folder)) return folder;
  return `${home.replace(/[\\/]+$/, "")}${folder.slice(1)}`;
}

/** The current settings, outside React. */
export function currentEngineSettings(): EngineSettings {
  return engineSettings(useProject.getState().settings?.plugins?.[ENGINE_SETTINGS_ID]);
}

export function useEngineSettings(): EngineSettings {
  const raw = useProject((s) => s.settings?.plugins?.[ENGINE_SETTINGS_ID]);
  return engineSettings(raw);
}

/** `0.0.1 r59` of what the engine says its version is (`0.0.1 r59 (commit …, source …)`). */
export function engineRevision(version: string | null | undefined): string | null {
  const short = version?.split(" (")[0]?.trim();
  return short || null;
}

/** Where the engine in use was found, as the status foot and Settings say it. */
export function engineFrom(from: string | null | undefined): string | null {
  switch (from) {
    case "app":
      return tx("came with the app");
    case "settings":
      return tx("set in Settings");
    case "dev":
      return tx("named by this checkout");
    case "path":
      return tx("found on PATH");
    default:
      return null;
  }
}

/**
 * "Choose the engine…": a file picker whose answer becomes the setting at once.
 * Resolves to whether a file was chosen.
 */
export async function chooseEngine(): Promise<boolean> {
  const [{ open }, { commands }, { call }] = await Promise.all([
    import("./dialog"),
    import("@/bindings"),
    import("./ipc"),
  ]);
  const picked = await open({ directory: false, multiple: false, title: tx`Choose the engine` });
  const file = Array.isArray(picked) ? picked[0] : picked;
  if (!file) return false;
  const settings = await call(commands.settingsSet("global", `${ENGINE_SETTINGS_KEY}.frostPath`, JSON.stringify(file)));
  useProject.setState({ settings });
  return true;
}
