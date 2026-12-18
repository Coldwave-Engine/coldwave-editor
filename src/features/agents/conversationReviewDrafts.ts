import { tx } from "@/platform/i18n";
import type { AgentConversationReview, AgentConversationReviewRequest } from "@/workbench/agentConversations";

type Values = AgentConversationReviewRequest["values"];
export const reviewValues = (review: AgentConversationReview): Values =>
  Object.fromEntries(
    review.fields.map((field) => [field.id, Array.isArray(field.value) ? [...field.value] : field.value]),
  );

interface ReviewDraftSnapshot {
  base: AgentConversationReview;
  values: Values;
  dirty: boolean;
  generation: number;
  pending: Promise<void> | null;
  action: string | null;
  error: string;
}

const drafts = new Map<string, Map<string, ConversationReviewDraft>>();

class ConversationReviewDraft {
  private snapshot: ReviewDraftSnapshot;
  private listeners = new Set<() => void>();

  constructor(
    private task: string | undefined,
    review: AgentConversationReview,
  ) {
    this.snapshot = {
      base: review,
      values: reviewValues(review),
      dirty: false,
      generation: 0,
      pending: null,
      action: null,
      error: "",
    };
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    this.retain();
    return () => {
      this.listeners.delete(listener);
      this.retain();
    };
  };

  update(patch: Partial<ReviewDraftSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.retain();
    for (const listener of this.listeners) listener();
  }

  private retain() {
    if (!this.task) return;
    const cards = drafts.get(this.task) ?? new Map<string, ConversationReviewDraft>();
    const { base, dirty, pending, action } = this.snapshot;
    if (this.listeners.size || dirty || pending || action !== null) {
      cards.set(base.id, this);
      drafts.set(this.task, cards);
    } else if (cards.get(base.id) === this) {
      cards.delete(base.id);
      if (!cards.size) drafts.delete(this.task);
    }
  }
}

export function conversationReviewDraft(task: string | undefined, review: AgentConversationReview) {
  return (task && drafts.get(task)?.get(review.id)) || new ConversationReviewDraft(task, review);
}

const flushers = new Map<string, Set<() => Promise<void>>>();

export function registerConversationReviewFlush(task: string, flush: () => Promise<void>): () => void {
  const active = flushers.get(task) ?? new Set<() => Promise<void>>();
  active.add(flush);
  flushers.set(task, active);
  return () => {
    active.delete(flush);
    if (!active.size && flushers.get(task) === active) flushers.delete(task);
  };
}

export async function flushConversationReview(task: string): Promise<void> {
  // oxlint-disable-next-line no-await-in-loop -- each review flushes after the one before, so their saves do not race
  for (const flush of [...(flushers.get(task) ?? [])]) await flush();
  if ([...(drafts.get(task)?.values() ?? [])].some((draft) => draft.getSnapshot().dirty || draft.getSnapshot().pending))
    throw new Error(tx("Could not save this review. Your edits are kept."));
}
