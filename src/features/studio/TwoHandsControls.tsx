/** The card's next steps use the kit buttons, and the hand's live turn state. */
import { useRef, useState } from "react";
import { Popup } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import type { EngineCopy } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { useCopies } from "./copies";
import { useHandConversation } from "./party";
import { fixUnavailable } from "./twoHandsFix";
import own from "./TwoHands.module.css";

export function TwoHandsControls({
  copies,
  failed,
  busy,
}: {
  copies: readonly EngineCopy[];
  failed: boolean;
  busy: boolean;
}) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={kit.ib}
        data-two-hands-more=""
        aria-label={tx("More ways for two hands")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" />
      </button>
      <Popup open={open} onClose={() => setOpen(false)} anchor={anchor} placement="bottom-end">
        <div className={own.controls} onClick={() => setOpen(false)}>
          <button
            type="button"
            className={kit.btn}
            disabled={busy}
            onClick={() => void executeAction("studio.twoHands.compare")}
          >
            {tx("Compare")}
          </button>
          {failed && copies.map((copy) => <AskFix key={copy.copy} copy={copy} busy={busy} />)}
        </div>
      </Popup>
    </>
  );
}

function AskFix({ copy, busy }: { copy: EngineCopy; busy: boolean }) {
  const tx = useTx();
  const task = useHandConversation(copy.hand, copy.who);
  const live = useCopies((s) => s.copies?.find((c) => c.copy === copy.copy));
  const who = copy.who ?? copy.copy;
  const reason = fixUnavailable(live ?? copy, task);
  return (
    <button
      type="button"
      className={kit.btn}
      disabled={busy || reason !== null}
      title={reason ?? undefined}
      onClick={() => void executeAction("studio.twoHands.fix", copy.copy)}
    >{tx`Ask ${who} to fix`}</button>
  );
}
