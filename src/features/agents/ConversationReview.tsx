import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { tx } from "@/platform/i18n";
import { Button, Input } from "@/ui";
import type { AgentConversationReview, AgentConversationReviewRequest } from "@/workbench/agentConversations";
import { conversationReviewDraft, registerConversationReviewFlush, reviewValues } from "./conversationReviewDrafts";
import styles from "./ConversationReview.module.css";

interface Props {
  review: AgentConversationReview;
  conversationId?: string;
  disabled?: boolean;
  onReview: (request: AgentConversationReviewRequest) => Promise<AgentConversationReview | undefined>;
}

export function ConversationReview(props: Props) {
  return <ReviewFields key={JSON.stringify([props.conversationId, props.review.id])} {...props} />;
}

function ReviewFields({ review, conversationId, disabled, onReview }: Props) {
  const id = useId();
  const [draft] = useState(() => conversationReviewDraft(conversationId, review));
  const state = useSyncExternalStore(draft.subscribe, draft.getSnapshot);
  const { values, error } = state;
  const busy = state.pending !== null || state.action !== null;
  const transitioning = state.action !== null;
  const [failedAction, setFailedAction] = useState<string | null>(null);
  const [conflict, setConflict] = useState(
    () => state.dirty && !state.pending && state.base.revision !== review.revision,
  );
  const observed = useRef<AgentConversationReview | null>(
    state.pending && state.base.revision !== review.revision ? null : review,
  );
  const latest = useRef({ review, disabled, onReview, conflict });
  const active = useRef(true);
  const submit = useRef<(action: string | null) => Promise<void>>(async () => {});
  // oxlint-disable-next-line react/refs -- the latest snapshot is read only by event handlers.
  latest.current = { review, disabled, onReview, conflict };

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (state.pending || review === observed.current) return;
    observed.current = review;
    if (state.dirty && review.revision !== state.base.revision) {
      // oxlint-disable-next-line react/set-state-in-effect -- detect a conflicting external snapshot without replacing the retained draft.
      setConflict(true);
      return;
    }
    if (!state.dirty && review !== state.base) draft.update({ base: review, values: reviewValues(review) });
  }, [review, draft, state.pending, state.dirty, state.base]);

  // oxlint-disable-next-line react/refs -- timers and event handlers use the latest submission callback.
  submit.current = async (action) => {
    if (action !== null) {
      if (!active.current || draft.getSnapshot().action !== null) return;
      setFailedAction(null);
      draft.update({ action });
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- waits until no save is pending; a finished save may have started the next
      while (draft.getSnapshot().pending) await draft.getSnapshot().pending;
      if (!active.current) return;
      const current = draft.getSnapshot();
      if (latest.current.conflict)
        throw new Error(tx("This review changed while you were editing. Your edits are kept."));
      if (latest.current.disabled && current.dirty) throw new Error(tx("This conversation is read-only."));
      if (latest.current.disabled || (action === null && !current.dirty)) return;
      const card = current.base;
      const captured = current.generation;
      const request = { cardId: card.id, revision: card.revision, action, values: { ...current.values } };
      const run = Promise.resolve().then(async () => {
        if (!active.current) throw new Error(tx("Could not save this review. Your edits are kept."));
        const next = await latest.current.onReview(request);
        if (action !== null && active.current) setFailedAction(next?.error ? action : null);
        const unchanged = draft.getSnapshot().generation === captured;
        if (next?.id === card.id) {
          draft.update({
            base: next,
            ...(unchanged ? { values: reviewValues(next), dirty: false } : {}),
          });
        } else if (action !== null && unchanged) {
          draft.update({ dirty: false });
        } else {
          throw new Error(tx("This review changed while you were editing. Your edits are kept."));
        }
      });
      draft.update({ pending: run, error: "" });
      try {
        await run;
      } finally {
        if (draft.getSnapshot().pending === run) draft.update({ pending: null });
      }
    } catch (cause) {
      if (action !== null && active.current) setFailedAction(action);
      draft.update({
        error: cause instanceof Error ? cause.message : tx("Could not save this review. Your edits are kept."),
      });
      throw cause;
    } finally {
      if (action !== null) draft.update({ action: null });
    }
  };

  useEffect(() => {
    if (conversationId)
      return registerConversationReviewFlush(conversationId, async () => {
        do {
          if (!active.current) throw new Error(tx("Could not save this review. Your edits are kept."));
          // oxlint-disable-next-line no-await-in-loop -- each save lands before the review is checked for edits made meanwhile
          await submit.current(null);
        } while (draft.getSnapshot().dirty || draft.getSnapshot().pending);
      });
  }, [conversationId, draft]);

  useEffect(() => {
    if (!state.generation || conflict || disabled) return;
    const timer = setTimeout(() => void submit.current(null).catch(() => {}), 350);
    return () => clearTimeout(timer);
  }, [state.generation, conflict, disabled]);

  const change = (field: string, value: string | string[]) => {
    const current = draft.getSnapshot();
    if (current.action !== null) return;
    draft.update({ values: { ...current.values, [field]: value }, dirty: true, generation: current.generation + 1 });
  };
  const restore = () => {
    const current = latest.current.review;
    draft.update({ base: current, values: reviewValues(current), dirty: false, error: "" });
    setConflict(false);
    setFailedAction(null);
  };

  return (
    <section
      className={styles.review}
      aria-labelledby={`${id}-title`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          void submit.current(null).catch(() => {});
      }}
    >
      <div className={styles.heading}>
        <h3 id={`${id}-title`}>{review.title}</h3>
        {review.status && <span className={styles.status}>{review.status}</span>}
      </div>
      <div className={styles.fields}>
        {review.fields.map((field) => {
          const fieldId = `${id}-field-${field.id}`;
          const value = values[field.id] ?? field.value;
          const choices = field.kind === "select" || field.kind === "multiselect";
          return (
            <div
              key={field.id}
              className={choices || (field.readOnly && field.kind === "text") ? styles.choice : styles.field}
            >
              <label htmlFor={fieldId}>{field.label}</label>
              {field.readOnly && !choices ? (
                <output id={fieldId} className={styles.readOnly} aria-label={field.label}>
                  {Array.isArray(value) ? value.join(", ") : value}
                </output>
              ) : choices ? (
                <select
                  id={fieldId}
                  multiple={field.kind === "multiselect"}
                  value={value}
                  disabled={field.readOnly || transitioning}
                  onChange={(event) =>
                    change(
                      field.id,
                      field.kind === "multiselect"
                        ? [...event.currentTarget.selectedOptions].map((option) => option.value)
                        : event.currentTarget.value,
                    )
                  }
                >
                  {field.options?.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : field.kind === "multiline" ? (
                <textarea
                  id={fieldId}
                  value={typeof value === "string" ? value : ""}
                  readOnly={field.readOnly || transitioning}
                  className={styles.description}
                  rows={8}
                  onChange={(event) => change(field.id, event.currentTarget.value)}
                />
              ) : (
                <Input
                  id={fieldId}
                  value={typeof value === "string" ? value : ""}
                  readOnly={field.readOnly || transitioning}
                  onChange={(event) => change(field.id, event.currentTarget.value)}
                />
              )}
            </div>
          );
        })}
      </div>
      {conflict && (
        <div className={styles.error} role="alert">
          <span>{tx("This review changed while you were editing. Your edits are kept.")}</span>
          <Button size="small" onClick={restore}>
            {tx("Use latest review")}
          </Button>
        </div>
      )}
      {(error || review.error) && (
        <p className={styles.error} role="alert">
          {error || review.error}
        </p>
      )}
      <div className={styles.footer}>
        <span className={styles.saving} role="status">
          {transitioning ? tx("Working…") : busy ? tx("Saving…") : ""}
        </span>
        <div className={styles.actions}>
          {review.actions.map((action) => (
            <Button
              key={action.id}
              variant={action.primary ? "primary" : "secondary"}
              disabled={disabled || conflict || action.disabled || busy}
              onClick={() => void submit.current(action.id).catch(() => {})}
            >
              {failedAction === action.id ? tx("Try again: {action}").replace("{action}", action.label) : action.label}
            </Button>
          ))}
        </div>
      </div>
    </section>
  );
}
