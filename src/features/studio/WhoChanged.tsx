/**
 * "Changed by Claude at step 362" on a value's row, in the agent's colour: said where the
 * engine saw an agent's hand write the value last, and not where a person has set it since.
 */
import { useTx } from "@/platform/i18n";
import type { ChangedBy as By } from "./changedBy";
import look from "./PartLook.module.css";

export function WhoChanged({ by }: { by: By | null }) {
  const tx = useTx();
  if (!by) return null;
  const { who, step } = by;
  return (
    <p className={look.by} data-tone={by.tone} data-testid="studio-changed-by">
      {tx`Changed by ${who} at step ${step}`}
    </p>
  );
}
