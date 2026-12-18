/**
 * "!" in the composer, in a game (agents frame R8): while the person types a line that starts
 * with "!", the composer says quietly that it is not sent to the agent: it runs in the game's
 * folder, and it is their step, not the agent's. ↵ runs it (upstream's composer runs `!` lines in
 * the conversation's folder); the step it leaves is drawn by ShellStep.tsx.
 */
import { providerName } from "@/features/agents/session/shared";
import { HOME, useAgents } from "@/features/agents/store";
import { useTx } from "@/platform/i18n";
import { projectFolder } from "./model";
import { useStudio } from "./store";
import styles from "./ShellLine.module.css";

export function ShellLine() {
  const tx = useTx();
  const key = useAgents((s) => (s.homeOpen ? HOME : (s.docked ?? HOME)));
  const shell = useAgents((s) => {
    const text = s.composers.get(key)?.text ?? "";
    return text.startsWith("!") && !s.composers.get(key)?.images.length;
  });
  const provider = useAgents((s) => s.tasks.get(key)?.provider ?? null);
  const project = useStudio((s) => s.project);
  if (!shell || !project) return null;
  const folder = projectFolder(project).replace(/^.*\//, "");
  const agent = provider ? providerName(provider) : tx("the agent");
  return (
    <p className={styles.line} data-testid="studio-shell-line">
      <span>{tx`Runs in ${folder}/ · your step, not ${agent}'s`}</span>
      <kbd className={styles.key} aria-hidden="true">
        ↵
      </kbd>
    </p>
  );
}
