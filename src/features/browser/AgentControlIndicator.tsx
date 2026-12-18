import { tx } from "@/platform/i18n";
import { Button, Icon } from "@/ui";
import styles from "./AgentControlIndicator.module.css";

interface Props {
  agent: boolean;
  loading: boolean;
  onResume: () => void;
  onTakeControl: () => void;
}
export function AgentControlIndicator({ agent, loading, onResume, onTakeControl }: Props) {
  return (
    <div className={styles.control} data-agent={agent || undefined} role="group" aria-label={tx("Browser control")}>
      {agent && (
        <span
          className={styles.pointer}
          aria-hidden="true"
          title={tx("The pointer marks the page control the agent is using.")}
        >
          <Icon name="automation-pointer" size={14} />
        </span>
      )}
      <span className={styles.status} role="status" aria-live="polite" aria-atomic="true">
        <span className={styles.label}>
          {agent ? tx(loading ? "Agent control" : "Agent control enabled") : tx("You have control")}
        </span>
        {loading && <span className={styles.activity}>{tx("Loading page…")}</span>}
      </span>
      <Button size="small" variant="ghost" onClick={agent ? onTakeControl : onResume}>
        {tx(agent ? "Take control" : "Allow agent control")}
      </Button>
    </div>
  );
}
