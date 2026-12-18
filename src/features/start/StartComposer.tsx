/**
 * The start screen's first way in: say the game you want, in the panel at the right where a
 * game's conversation stands once it is open (the same place and look, so starting a game and
 * working on it are one surface): its title, room for the agent's replies, the well at its foot.
 * An agent starts from the nearest finished game. With no coding agent set up the well's row
 * says so, with the way to set one up, and nothing is sent until there is one. Focused
 * (`startComposer` "focused"), it is a short field over the game in front instead, with one
 * quiet line under it, and travels to that panel once the agent starts (handoff.ts).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { companyProviders, preferredCompanyProvider } from "@/features/agents/providerPolicy";
import { useAgents } from "@/features/agents/store";
import type { StartComposerPlace } from "@/platform/engineSettings";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { ComposerBar } from "./ComposerBar";
import { handOff } from "./handoff";
import { baseTemplate, useStart } from "./model";
import styles from "./Landing.module.css";
import looks from "./StartLooks.module.css";

/**
 * The name of the agent a described game goes to: the one the person chose while it is
 * installed, else the first installed one, as the Agents view picks it for a fresh task
 * (store.ts, the handoff's `localProvider`). Never simply the first one listed: a message
 * would go to an agent other than the one named.
 */
export function useChosenAgent(): string | undefined {
  const listed = useStart((s) => s.agents);
  // The agents the window's conversations have, as they are now; the landing's own list was
  // read when it loaded, perhaps before an agent was set up.
  const live = useAgents((s) => s.providers);
  const chosen = useAgents((s) => s.draft.localProvider ?? s.draft.provider);
  const installed = live.filter((a) => a.installed);
  const agents = installed.length ? installed : listed;
  if (!agents?.length) return undefined;
  const id = preferredCompanyProvider(companyProviders(agents), chosen);
  return agents.find((a) => a.id === id)?.name;
}

/** "Say the game you want": an agent starts from the nearest finished game. */
export function StartComposer({
  waits,
  count,
  place = "panel",
  head,
  children,
}: {
  waits: boolean;
  count: number;
  /** The panel at the right, full height; or a short focused field over the game in front. */
  place?: StartComposerPlace;
  /** "landing": the column's head and what stands over the composer (the finished games). */
  head?: ReactNode;
  children?: ReactNode;
}) {
  const tx = useTx();
  const agent = useChosenAgent();
  const busy = useStart((s) => s.busy);
  const [text, setText] = useState("");
  const well = useRef<HTMLDivElement>(null);
  const blocked = !!busy || waits || !agent;
  const send = () => {
    if (!text.trim() || blocked) return;
    // The nearest finished game stands in front with the name the description gives.
    const nearest = baseTemplate(useStart.getState());
    if (nearest) void executeAction("start.front", { template: nearest });
    void executeAction("start.makeFromPrompt", text);
  };
  // Focused: once the agent starts on the game said here, the field travels to the panel where
  // the game's conversation stands.
  const [handed, setHanded] = useState(false);
  useEffect(() => {
    if (place !== "focused" || busy !== "prompt" || handed || !well.current) return;
    if (handOff(well.current)) setHanded(true);
  }, [place, busy, handed]);
  const hint = waits
    ? tx("It is made once the engine is there.")
    : tx`An agent starts from the nearest of the ${count} finished games, and it opens running, with its test.`;
  // Focused, the field grows with the words, three lines to five (its CSS bounds it).
  const grow = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const area = grow.current;
    if (place !== "focused" || !area) return;
    area.style.height = "";
    if (area.scrollHeight > area.clientHeight) area.style.height = `${area.scrollHeight + 2}px`;
  }, [text, place]);
  const field = (
    <textarea
      ref={grow}
      value={text}
      rows={3}
      placeholder={
        place === "landing"
          ? tx("Say the game you want")
          : tx("A paper boat that dodges rocks down a river, steered with the arrow keys")
      }
      aria-label={tx("Say the game you want")}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          send();
        }
      }}
    />
  );
  const sendKey = (
    <button
      type="button"
      className={styles.send}
      aria-label={tx("Send")}
      title={agent ? tx("Send") : tx("Set up a coding agent first")}
      disabled={!text.trim() || blocked}
      onClick={send}
    >
      <Icon name="send" />
    </button>
  );
  const setUp = (
    <button type="button" className={styles.link} onClick={() => void executeAction("agents.addAgent")}>
      {tx("Set one up…")}
    </button>
  );
  if (place === "focused")
    return (
      <section
        className={styles.focus}
        data-part="focus"
        aria-labelledby="start-ask-title"
        data-testid="start-ask"
        data-handed={handed || undefined}
      >
        <h2 id="start-ask-title" className={styles.focusTitle} data-part="focusTitle">
          {tx("Say the game you want")}
        </h2>
        <div ref={well} className={styles.focusWell} data-part="focusWell" data-testid="start-composer">
          {field}
          {sendKey}
        </div>
        <p className={styles.focusHint} data-part="focusHint" title={agent ? undefined : hint}>
          {agent ? (
            <>
              <span className={styles.agent}>{agent}</span>
              <span>{hint}</span>
            </>
          ) : (
            <span className={styles.noAgent} data-testid="start-no-agent">
              <span>{tx("No coding agent is set up")}</span>
              {setUp}
            </span>
          )}
        </p>
      </section>
    );
  const landing = place === "landing";
  return (
    <aside
      className={styles.ask}
      data-part="ask"
      aria-labelledby={landing ? undefined : "start-ask-title"}
      aria-label={landing ? tx("Start from a finished game") : undefined}
      data-testid="start-ask"
    >
      {landing ? (
        head
      ) : (
        <div className={kit.head}>
          <h2 id="start-ask-title" className={`${kit.title} ${styles.askTitle}`}>
            {tx("Say the game you want")}
          </h2>
        </div>
      )}
      {/* Where the agent's replies come once it starts; until then, what it will do. On the
          landing, the finished games, and under them what an agent does with what is said. */}
      {landing ? (
        <>
          <div className={looks.askList}>{children}</div>
          <p className={looks.askOr}>
            {waits
              ? tx("Or say the game you want; it is made once the engine is there.")
              : tx`Or say the game you want. An agent starts from the nearest of the ${count} finished games, and it opens running, with its test.`}
          </p>
        </>
      ) : (
        <div className={styles.askBody}>
          <p className={styles.askLine}>{hint}</p>
        </div>
      )}
      <div ref={well} className={styles.composer} data-testid="start-composer" data-agent={agent ? "" : undefined}>
        {field}
        <div className={styles.composerRow}>
          {agent && landing ? (
            <ComposerBar agent={agent} />
          ) : agent ? (
            <span className={styles.agent}>{agent}</span>
          ) : (
            <span
              className={styles.noAgent}
              data-testid="start-no-agent"
              title={tx("One makes the game from your words.")}
            >
              <Icon name="why" small />
              <span>{tx("No coding agent is set up")}</span>
              {setUp}
            </span>
          )}
          {sendKey}
        </div>
      </div>
    </aside>
  );
}
