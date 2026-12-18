/**
 * The start composer's row as the game's composer draws it (frame.css, .vx-cr): add, then the
 * agent, its model, its effort and its mode, each the value the agent's next conversation will
 * start with (the Agents view's draft, as `draftConfig` reads it), then send at the end. A value
 * the agent does not offer is not drawn. The row says them in the game's composer's own words
 * (`rowWords`: a mode is "Never asks" here as it is there, never the agent's name for it);
 * choosing another is the game's composer's, once the game is open.
 */
import { companyProviders, preferredCompanyProvider } from "@/features/agents/providerPolicy";
import { rowWords } from "@/features/agents/rowControls";
import { draftConfig, useAgents } from "@/features/agents/store";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { useStart } from "./model";
import styles from "./Landing.module.css";
import looks from "./StartLooks.module.css";

/** The names of the chosen agent's model, effort and mode for its next conversation. */
export function useComposerSettings(): string[] {
  const tx = useTx();
  const live = useAgents((s) => s.providers);
  // The landing's own list, read when it loaded, until the conversations' list has them.
  const listed = useStart((s) => s.agents);
  const draft = useAgents((s) => s.draft);
  // Read so that a catalog that arrives later is shown.
  useAgents((s) => s.modelCatalogs);
  const installed = live.some((p) => p.installed) ? live.filter((p) => p.installed) : (listed ?? []);
  if (!installed.length) return [];
  const id = preferredCompanyProvider(companyProviders(installed), draft.localProvider ?? draft.provider);
  const provider = installed.find((p) => p.id === id);
  // An agent that reports no settings (yet) has none to say.
  if (!provider?.config) return [];
  const config = draftConfig(provider, provider.id === draft.provider ? draft : { ...draft, config: {} });
  return rowWords(provider.id, config).map((word) => (word.verbatim ? word.text : tx(word.text)));
}

/** Add (once the game is made), the agent, what it starts with. */
export function ComposerBar({ agent }: { agent: string }) {
  const tx = useTx();
  const settings = useComposerSettings();
  return (
    <>
      <button
        type="button"
        className={looks.add}
        disabled
        aria-label={tx("Add files")}
        title={tx("Files are added to the game's conversation, once the game is made")}
      >
        <Icon name="plus" />
      </button>
      <span className={styles.agent}>{agent}</span>
      {settings.map((name) => (
        <span key={name} className={styles.agent} data-testid="start-composer-setting">
          {name}
        </span>
      ))}
    </>
  );
}
