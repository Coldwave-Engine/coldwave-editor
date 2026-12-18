/** Settings › Engine: every control edits the dialog's staged form. */
import { useEffect, useId, useState } from "react";
import { commands, type EngineStatus } from "@/bindings";
import {
  AGENT_NAME,
  engineFrom,
  engineRevision,
  DEFAULT_ENGINE_SETTINGS,
  DEFAULT_GAMES_FOLDER,
  ENGINE_SETTINGS_ID,
  engineSettings,
} from "@/platform/engineSettings";
import { tx } from "@/platform/i18n";
import { call } from "@/platform/ipc";
import { Button, Input, T, Toggle } from "@/ui";
import { useSettingsForm } from "@/workbench/contributions";
import { everyTool, setEveryTool } from "./features";
import styles from "./EngineSettingsPage.module.css";

type Found =
  | { state: "checking" }
  | { state: "found"; frost: string; from: string | null; version: string | null }
  | { state: "problem"; text: string };

/** What the backend finds for `frostPath` ("" means: the one that came with the app, then the others), asked again a moment after typing stops. */
function useVen(frostPath: string): Found {
  const [answer, setAnswer] = useState<{ frostPath: string; found: Found } | null>(null);
  useEffect(() => {
    let stale = false;
    const show = (found: Found) => !stale && setAnswer({ frostPath, found });
    const timer = setTimeout(() => {
      call(commands.engineStatus(frostPath || null)).then(
        (status: EngineStatus) =>
          show(
            status.frost
              ? {
                  state: "found",
                  frost: status.frost,
                  from: engineFrom(status.frostFrom),
                  version: engineRevision(status.frostVersion),
                }
              : { state: "problem", text: status.frostProblem ?? tx`The engine was not found.` },
          ),
        (e: unknown) => show({ state: "problem", text: e instanceof Error ? e.message : String(e) }),
      );
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [frostPath]);
  return answer?.frostPath === frostPath ? answer.found : { state: "checking" };
}

export function EngineSettingsPage() {
  const form = useSettingsForm();
  const all = form.useValue("plugins") as Record<string, Record<string, unknown>> | undefined;
  const stored = all?.[ENGINE_SETTINGS_ID];
  const settings = engineSettings(stored);
  // The field shows what was typed; `engineSettings` trims it for the ones who read it.
  const frostPath = typeof stored?.frostPath === "string" ? stored.frostPath : "";
  const set = (key: string, value: unknown) => form.setMapEntry("plugins", [ENGINE_SETTINGS_ID, key], value);
  const found = useVen(settings.frostPath);
  // What is being typed, while it may be out of range; the stored rate otherwise.
  const [typedRate, setTypedRate] = useState<string | null>(null);
  const [allTools, setAllTools] = useState(everyTool);
  const pathId = useId();
  const rateId = useId();
  const gamesId = useId();
  const nameId = useId();
  const gamesFolder = typeof stored?.gamesFolder === "string" ? stored.gamesFolder : "";

  const browseGames = async () => {
    const { open } = await import("@/platform/dialog");
    const picked = await open({
      directory: true,
      multiple: false,
      title: tx`Select the folder for new games`,
      defaultPath: /^~/.test(settings.gamesFolder) ? undefined : settings.gamesFolder || undefined,
    });
    const folder = Array.isArray(picked) ? picked[0] : picked;
    if (folder) set("gamesFolder", folder);
  };

  const browse = async () => {
    const { open } = await import("@/platform/dialog");
    const picked = await open({
      directory: false,
      multiple: false,
      title: tx`Choose the engine`,
      defaultPath: settings.frostPath || undefined,
    });
    const file = Array.isArray(picked) ? picked[0] : picked;
    if (file) set("frostPath", file);
  };

  return (
    <div className={styles.page}>
      <section className={styles.row}>
        <label htmlFor={pathId} className={styles.label}>
          <T>Path to the engine</T>
        </label>
        <div className={styles.path}>
          <Input
            id={pathId}
            mono
            value={frostPath}
            placeholder={tx`Empty: the engine that came with the app`}
            onChange={(e) => set("frostPath", e.target.value)}
          />
          <Button onClick={() => void browse()}>
            <T>Browse…</T>
          </Button>
        </div>
        <p className={styles.hint}>
          <T>The engine's command-line tool. It serves the game you see here.</T>
        </p>
        {found.state === "checking" && (
          <p className={styles.hint} data-testid="engine-frost-status">
            <T>Checking…</T>
          </p>
        )}
        {found.state === "found" && (
          <p className={styles.found} data-testid="engine-frost-status">
            <T>In use:</T> {found.version && <span>{found.version}, </span>}
            {found.from && <span>{found.from}: </span>}
            <code>{found.frost}</code>
          </p>
        )}
        {found.state === "problem" && (
          <p role="alert" className={styles.problem} data-testid="engine-frost-status">
            {found.text}
          </p>
        )}
      </section>

      <section className={styles.row}>
        <label htmlFor={gamesId} className={styles.label}>
          <T>Games folder</T>
        </label>
        <div className={styles.path}>
          <Input
            id={gamesId}
            mono
            value={gamesFolder}
            placeholder={DEFAULT_GAMES_FOLDER}
            onChange={(e) => set("gamesFolder", e.target.value)}
          />
          <Button onClick={() => void browseGames()}>
            <T>Browse…</T>
          </Button>
        </div>
        <p className={styles.hint}>
          <T>Where the start screen makes a new game, in a folder with the game's name. ~ is your home folder.</T>
        </p>
      </section>

      <section className={styles.row}>
        <label htmlFor={rateId} className={styles.label}>
          <T>Pictures per second</T>
        </label>
        <Input
          id={rateId}
          type="number"
          min={1}
          max={60}
          step={1}
          className={styles.rate}
          value={typedRate ?? String(settings.frameRate)}
          onChange={(e) => {
            setTypedRate(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isInteger(n) && n >= 1 && n <= 60) set("frameRate", n);
          }}
          onBlur={() => setTypedRate(null)}
        />
        <p className={styles.hint}>
          <T>How often the game is drawn while it plays, from 1 to 60.</T>
        </p>
      </section>

      <section className={styles.row}>
        <Toggle
          checked={settings.startOnOpen}
          onChange={(on) => set("startOnOpen", on)}
          label={<T>Start the game when a project opens</T>}
        />
        {settings.startOnOpen === DEFAULT_ENGINE_SETTINGS.startOnOpen ? null : (
          <p className={styles.hint}>
            <T>The Display stays empty until you start the game yourself.</T>
          </p>
        )}
      </section>

      <section className={styles.row}>
        <Toggle
          checked={allTools}
          onChange={(on) => {
            setEveryTool(on);
            setAllTools(on);
          }}
          label={<T>Show every tool of the editor underneath</T>}
        />
        <p className={styles.hint}>
          <T>
            Databases, containers, other machines, build systems of other languages, devices, notebooks and a web
            browser. They have nothing to do with making a game. Takes effect when Coldwave starts again.
          </T>
        </p>
      </section>

      <section className={styles.row}>
        <h3 className={styles.label}>
          <T>Agents</T>
        </h3>
        <label htmlFor={nameId} className={styles.label}>
          <T>Name of the game's agent</T>
        </label>
        <Input
          id={nameId}
          className={styles.name}
          value={typeof stored?.agentName === "string" ? stored.agentName : ""}
          placeholder={AGENT_NAME}
          maxLength={60}
          onChange={(e) => set("agentName", e.target.value)}
        />
        <p className={styles.hint}>
          <T>
            The agents the editor starts in a game go by this name. Beside it the editor always says which agent and
            model run underneath. Kept in this project's settings when you change it for the project.
          </T>
        </p>
        <p className={styles.hint}>
          <T>
            A game project offers agents the engine's MCP server, listed as coldwave under Agents › External MCP
            Servers. It is on in a game, and you can turn it off there.
          </T>
        </p>
        <p className={styles.hint}>
          <T>It runs its own copy of the game, apart from the one you see here.</T>
        </p>
      </section>
    </div>
  );
}
