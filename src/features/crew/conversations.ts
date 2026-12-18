import type { AgentQuestion, AgentTask } from "@/bindings";
import { tx } from "@/platform/i18n";
import { pngDataUrl } from "@/platform/pngDataUrl";
import { agentConversationId, type AgentConversationProvider } from "@/workbench/agentConversations";
import { sendMemberMessage } from "./memberMessage";
import { createChatStream } from "./chatStream";
import { openTaskConversation } from "./taskConversations";
import { acceptEvent, eventGroup, parseEvent, projectEvents, type EventGroup } from "./chatEvents";
import {
  CREW_AGENT,
  CREW_CHAT,
  crewOrigin,
  CrewChatError,
  denied,
  identifier,
  invalid,
  row,
  text,
  type ChatBackend,
  type ChatOperation,
} from "./chatProtocol";
import { questionAnswers, questionEntry, type TaskQuestion } from "./taskQuestions";

interface MemberAsk {
  question: TaskQuestion;
  canAnswer: boolean;
  canDismiss: boolean;
}

function parseMemberAsks(
  raw: unknown,
  memberId: string,
  account: string,
  supervisor: string,
  submitted: ReadonlyMap<string, string>,
): MemberAsk[] {
  const list = row(raw).asks ?? [];
  if (!Array.isArray(list) || list.length > 200) throw invalid();
  const userLower = account.toLowerCase();
  const isSupervisor = !!supervisor && supervisor.toLowerCase() === userLower;
  const out: MemberAsk[] = [];
  const seen = new Set<string>();
  for (let idx = 0; idx < list.length; idx++) {
    const item = row(list[idx]);
    if (!identifier(item.id)) throw invalid();
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (item.member_id !== undefined && item.member_id !== memberId) throw invalid();
    const state = text(item.state ?? item.status, 64);
    const open = state === "open";
    const stored = submitted.get(item.id);
    if (!open && !stored) continue;
    const prompt = text(item.text, 4096) || text(item.question, 4096) || text(item.title, 4096);
    if (!prompt) continue;
    const rawOptions = Array.isArray(item.options) ? item.options : [];
    if (rawOptions.length > 64) throw invalid();
    const options: Array<{ label: string; description: string }> = [];
    const labels = new Set<string>();
    for (const rawOpt of rawOptions) {
      const label = typeof rawOpt === "string" ? text(rawOpt, 4096).trim() : text(row(rawOpt).label, 4096).trim();
      if (!label || labels.has(label)) continue;
      labels.add(label);
      options.push({ label, description: typeof rawOpt === "string" ? "" : text(row(rawOpt).description, 4096) });
    }
    const kind = text(item.kind, 64);
    const question: AgentQuestion = {
      answerKey: "0",
      question: prompt,
      header: kind ? kind[0]!.toUpperCase() + kind.slice(1) : undefined,
      options,
      multiSelect: false,
    };
    const answerText = !open
      ? text(item.answer, 4096) || text(item.outcome, 256) || stored || tx("Answered")
      : (stored ?? null);
    const inTo =
      Array.isArray(item.to) && item.to.some((entry) => typeof entry === "string" && entry.toLowerCase() === userLower);
    const inLadder =
      Array.isArray(item.ladder) &&
      item.ladder.some((rung) => {
        const step = row(rung);
        const to = typeof step.to === "string" ? step.to : "";
        return (
          !!step.asked_at && (to.replace(/^@/, "").toLowerCase() === userLower || (to === "supervisor" && isSupervisor))
        );
      });
    const derivedAllowed = isSupervisor || inTo || inLadder;
    const canAnswerFlag = item.can_answer !== undefined ? item.can_answer === true : derivedAllowed;
    const canDismissFlag =
      item.can_dismiss !== undefined ? item.can_dismiss === true : derivedAllowed && kind !== "approval";
    out.push({
      question: {
        id: 1_000_000 + idx,
        askId: item.id,
        title: text(item.title, 4096) || prompt,
        questions: [question],
        custom: [true],
        dismiss: canDismissFlag,
        chosen: answerText,
      },
      canAnswer: open && canAnswerFlag && !stored,
      canDismiss: open && canDismissFlag && !stored,
    });
  }
  return out;
}

export function createCrewConversations(backend: ChatBackend): AgentConversationProvider {
  const avatarCache = new Map<string, string>();
  const memberCache = new Map<string, Record<string, unknown>>();
  return {
    id: CREW_CHAT,
    agentProviderId: CREW_AGENT,
    label: "Crew",
    async open(target, id, publish, signal) {
      if (target.kind === "task") return openTaskConversation(backend, target, id, publish, signal);
      if (
        target.kind !== "member" ||
        !identifier(target.id) ||
        !target.account ||
        !crewOrigin() ||
        target.origin !== crewOrigin()
      )
        throw denied();
      const scope = { root: target.root, account: target.account };
      const owner = backend.owner?.();
      const valid = () => backend.valid(scope) && owner === backend.owner?.();
      if (!valid()) throw denied();
      const lifetime = new AbortController();
      const key = agentConversationId(target);
      const memberCacheKey = JSON.stringify([scope.account, target.id]);
      const cachedMember = memberCache.get(memberCacheKey);
      const answerKey = (askId: string) => `${key}:answer:${askId}`;
      const submitted = new Map<string, string>();
      const restoredAnswers = new Set<string>();
      let memberAsks: MemberAsk[] = [];
      let avatarDataUrl = cachedMember
        ? avatarCache.get(JSON.stringify([scope.account, target.id, text(cachedMember.avatar_url, 256)]))
        : undefined;
      let loadingAvatarKey = "";
      let closed = false,
        active = false,
        initializing = true,
        sending = false,
        loadingEarlier = false;
      let activityStatus: AgentTask["status"] = "ready",
        updatedMs = Date.now();
      let member: Record<string, unknown> = cachedMember ? { ...cachedMember } : {},
        shifts: Record<string, unknown>[] = [];
      let groups: EventGroup[] = [],
        current: EventGroup | undefined;
      let error = "",
        notice = "",
        status = tx("Connecting Crew activity…");
      let refreshTimer: ReturnType<typeof setTimeout> | undefined;
      let eventRefreshTimer: ReturnType<typeof setTimeout> | undefined;
      let refreshing: Promise<void> | undefined;
      const createdMs = Date.now();
      const check = () => {
        if (closed || signal.aborted || lifetime.signal.aborted) throw new DOMException("Aborted", "AbortError");
        if (!valid()) throw denied();
      };
      const request = async (operation: ChatOperation) => {
        check();
        const value = await backend.request(scope, operation, lifetime.signal);
        check();
        return value;
      };
      const earlier = () => {
        const index = shifts.findIndex((shift) => shift.id === current?.id);
        return (index < 0 ? shifts : shifts.slice(index + 1)).filter(
          (shift) => !groups.some((group) => group.id === shift.id && group.complete),
        );
      };
      const emit = () => {
        if (closed || signal.aborted) return;
        const needsInput =
          active && memberAsks.some((item) => item.question.chosen === null && (item.canAnswer || item.canDismiss));
        const task: AgentTask = {
          id,
          title: text(member.name, 256) || text(member.handle, 256) || target.id,
          provider: CREW_AGENT,
          status: sending ? "running" : error ? "failed" : needsInput ? "needsInput" : activityStatus,
          model: null,
          isolation: "local",
          cwd: target.root,
          projectRoot: target.root,
          branch: null,
          base: null,
          baseCommit: null,
          error: error || null,
          createdMs,
          updatedMs,
          config: [],
          commands: [],
          usage: null,
          queue: [],
          capabilities: { images: false, fork: false, rollback: false, steer: false, backgroundTasks: false },
        };
        const projected = projectEvents(active ? groups : [], scope.account);
        const questionPolicy: Record<number, { custom: boolean[]; dismiss: boolean }> = {};
        if (active) {
          for (const item of memberAsks) {
            const writable = (item.canAnswer || item.canDismiss) && member.status !== "archived";
            const entry = questionEntry(item.question, writable);
            projected.entries.push(entry);
            questionPolicy[item.question.id] = { custom: item.question.custom, dismiss: item.canDismiss };
          }
        }
        publish({
          task,
          ...projected,
          questionPolicy,
          canSend: active && !sending && member.can_message === true && member.status !== "archived",
          canLoadEarlier: active && !loadingEarlier && earlier().length > 0,
          historyLoading: (initializing && !error) || (active && ((!!current && !current.complete) || loadingEarlier)),
          subtitle: [text(member.team_display_name, 256) || text(member.team, 256), text(member.title, 256)]
            .filter(Boolean)
            .join(" · "),
          statusText: [tx("Shared Crew member activity"), notice || status].filter(Boolean).join(" · "),
          ...((active || initializing) && avatarDataUrl ? { avatarDataUrl } : {}),
          ...(error ? { error } : {}),
        });
      };
      const stopStream = () => stream.stop();
      const fail = (failure: unknown) => {
        if (closed || lifetime.signal.aborted || signal.aborted) return;
        initializing = false;
        error = failure instanceof Error ? failure.message : tx("Crew returned an invalid response.");
        if (!valid() || (failure instanceof CrewChatError && [401, 403, 404].includes(failure.status))) {
          active = false;
          groups = [];
          memberAsks = [];
          submitted.clear();
          current = undefined;
          stopStream();
        }
        emit();
      };
      const stream = createChatStream({
        request,
        check,
        stopRequest: (subscriptionId) => {
          void backend
            .request(scope, { kind: "streamStop", subscriptionId }, new AbortController().signal)
            .catch(() => {});
        },
        canReconnect: () => active && !closed && !signal.aborted && !lifetime.signal.aborted,
        changed: emit,
        live: () => {
          status = tx("Crew activity live");
          error = "";
        },
        event: (event, live) => {
          if (live) {
            updatedMs = Date.now();
            if (["system", "status", "ask", "result", "text"].includes(event.kind)) {
              clearTimeout(eventRefreshTimer);
              eventRefreshTimer = setTimeout(() => {
                eventRefreshTimer = undefined;
                if (!closed) void refresh().catch(() => {});
              }, 250);
            }
          }
        },
        failed: fail,
      });
      const startStream = (group: EventGroup) => stream.start(group);
      const refresh = (): Promise<void> => {
        if (refreshing) return refreshing;
        refreshing = (async () => {
          const [value, history, work] = await Promise.all([
            request({ kind: "member", memberId: target.id }),
            request({ kind: "shifts", memberId: target.id }),
            request({ kind: "work", memberId: target.id }).catch((err) => {
              if (err instanceof CrewChatError && [401, 403].includes(err.status)) throw err;
              return { asks: [] };
            }),
          ]);
          const next = row(value);
          if (next.id !== target.id || !Array.isArray(history) || history.length > 50) throw invalid();
          const rawAsks = row(work).asks;
          if (Array.isArray(rawAsks)) {
            for (const item of rawAsks) {
              const askId = row(item).id;
              if (identifier(askId) && !restoredAnswers.has(askId)) {
                restoredAnswers.add(askId);
                const saved = backend.attempt(answerKey(askId));
                if (saved) submitted.set(askId, saved.text);
              }
            }
          }
          const nextAsks = parseMemberAsks(work, target.id, scope.account, text(next.supervisor, 256), submitted);
          const nextAvatarUrl = text(next.avatar_url, 256);
          const avatarKey = JSON.stringify([scope.account, target.id, nextAvatarUrl]);
          const cachedAvatar = avatarCache.get(avatarKey);
          if (cachedAvatar) avatarDataUrl = cachedAvatar;
          else if (loadingAvatarKey !== avatarKey) {
            loadingAvatarKey = avatarKey;
            void request({
              kind: "memberAvatar",
              memberId: target.id,
              ...(nextAvatarUrl ? { avatarUrl: nextAvatarUrl } : {}),
            })
              .then((res) => {
                if (closed || signal.aborted || lifetime.signal.aborted || !valid()) return;
                const verified = pngDataUrl(row(res).avatarDataUrl);
                if (!verified) return;
                avatarCache.set(avatarKey, verified);
                if (avatarCache.size > 128) {
                  const oldest = avatarCache.keys().next().value;
                  if (oldest) avatarCache.delete(oldest);
                }
                if (loadingAvatarKey === avatarKey) {
                  avatarDataUrl = verified;
                  emit();
                }
              })
              .catch(() => {
                if (loadingAvatarKey === avatarKey) loadingAvatarKey = "";
              });
          }
          const nextShifts = history.map(row);
          if (nextShifts.some((shift) => !identifier(shift.id))) throw invalid();
          const selected =
            text(next.shift_task_id, 128) ||
            text(nextShifts.find((shift) => ["DONE", "FAILED", "CANCELLED"].includes(text(shift.state)))?.id, 128);
          if (selected && !identifier(selected)) throw invalid();
          const matchedShift = selected ? nextShifts.find((shift) => shift.id === selected) : undefined;
          const shiftTitle = text(matchedShift?.title, 4096);
          const state = text(next.state, 128);
          const nextStatus: AgentTask["status"] = ["working", "starting"].includes(state)
            ? "running"
            : state === "failed"
              ? "failed"
              : "ready";
          if (nextStatus !== activityStatus) updatedMs = Date.now();
          activityStatus = nextStatus;
          member = next;
          memberCache.set(memberCacheKey, {
            id: next.id,
            name: next.name,
            handle: next.handle,
            team: next.team,
            team_display_name: next.team_display_name,
            title: next.title,
            avatar_url: next.avatar_url,
          });
          if (memberCache.size > 128) {
            const oldest = memberCache.keys().next().value;
            if (oldest) memberCache.delete(oldest);
          }
          shifts = nextShifts;
          memberAsks = nextAsks;
          initializing = false;
          active = true;
          error = "";
          if (current?.id !== selected) {
            stopStream();
            current = selected
              ? (groups.find((group) => group.id === selected) ?? eventGroup(selected, shiftTitle))
              : undefined;
            if (current && !groups.includes(current)) groups.push(current);
          }
          if (selected) {
            const [, detail] = await Promise.all([
              current && !stream.active() ? startStream(current) : Promise.resolve(),
              request({ kind: "task", taskId: selected }).then((res) => {
                const parsed = row(row(res).task);
                if (parsed.id !== selected) throw denied();
                return parsed;
              }),
            ]);
            check();
            if (current?.id === selected && !current.title) {
              current.title = text(detail.title, 4096);
            }
          } else if (!current) {
            status = tx("Waiting for Crew activity");
          }
          emit();
        })()
          .catch((failure) => {
            fail(failure);
            throw failure;
          })
          .finally(() => {
            refreshing = undefined;
          });
        return refreshing;
      };
      const scheduleRefresh = () => {
        refreshTimer = setTimeout(() => {
          void refresh()
            .catch(() => {})
            .finally(() => {
              if (!closed) scheduleRefresh();
            });
        }, 30000);
      };
      const unsubscribe = backend.subscribe(() => {
        if (!valid()) fail(denied());
      });
      const close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(refreshTimer);
        clearTimeout(eventRefreshTimer);
        stopStream();
        lifetime.abort();
        unsubscribe();
        signal.removeEventListener("abort", close);
      };
      signal.addEventListener("abort", close, { once: true });
      emit();
      try {
        await refresh();
      } catch (failure) {
        close();
        throw failure;
      }
      scheduleRefresh();
      return {
        async send(value) {
          check();
          if (!active || sending || member.can_message !== true || member.status === "archived") throw denied();
          sending = true;
          error = "";
          notice = "";
          emit();
          try {
            await sendMemberMessage(backend, target, value, lifetime.signal);
            check();
            notice = tx("Accepted in the Crew member inbox. Follow activity for execution updates.");
          } catch (failure) {
            error = failure instanceof Error ? failure.message : tx("Crew returned an invalid response.");
            throw failure;
          } finally {
            sending = false;
            emit();
          }
        },
        async respond(permission, option) {
          check();
          const targetAsk = memberAsks.find((item) => item.question.id === permission);
          if (!active || sending || member.status === "archived" || !targetAsk || targetAsk.question.chosen !== null)
            throw denied();
          const answers = questionAnswers(targetAsk.question, option);
          const dismiss = answers.length === 0;
          if (dismiss ? !targetAsk.canDismiss : !targetAsk.canAnswer) throw denied();
          let operation: ChatOperation;
          let chosen: string;
          if (dismiss) {
            operation = { kind: "memberAnswer", memberId: target.id, askId: targetAsk.question.askId, answers: [] };
            chosen = tx("Dismissed");
          } else {
            const picked = answers[0]?.[0] ?? "";
            if (!picked.trim() || new TextEncoder().encode(picked).length > 3000) throw invalid();
            const isPreset = targetAsk.question.questions[0]?.options.some((opt) => opt.label === picked) === true;
            operation = isPreset
              ? { kind: "memberAnswer", memberId: target.id, askId: targetAsk.question.askId, answers: [[picked]] }
              : { kind: "memberAnswer", memberId: target.id, askId: targetAsk.question.askId, text: picked };
            chosen = picked;
          }
          sending = true;
          error = "";
          notice = "";
          emit();
          try {
            await request(operation);
            check();
            backend.saveAttempt(answerKey(targetAsk.question.askId), {
              text: chosen,
              clientId: targetAsk.question.askId,
            });
            submitted.set(targetAsk.question.askId, chosen);
            targetAsk.question.chosen = chosen;
            targetAsk.canAnswer = false;
            targetAsk.canDismiss = false;
            notice = tx("Accepted by Crew. Follow task activity for updates.");
            void refresh().catch(() => {});
          } catch (failure) {
            error = failure instanceof Error ? failure.message : tx("Crew returned an invalid response.");
            throw failure;
          } finally {
            sending = false;
            emit();
          }
        },
        reload: refresh,
        async loadEarlier() {
          check();
          if (loadingEarlier) return;
          const shift = earlier()[0];
          if (!shift || !identifier(shift.id)) return;
          loadingEarlier = true;
          emit();
          const group = eventGroup(shift.id, text(shift.title, 4096));
          let subscriptionId = "",
            ack: { generation: string; batch: number } | undefined;
          let count = 0,
            after = 0,
            noProgress = 0,
            progress = Date.now();
          const restart = async () => {
            if (subscriptionId) await request({ kind: "streamStop", subscriptionId });
            subscriptionId = crypto.randomUUID();
            after = group.cursor;
            count = 0;
            ack = undefined;
            group.transient.clear();
            await request({ kind: "streamStart", taskId: group.id, after, subscriptionId });
          };
          try {
            await restart();
            while (!group.complete) {
              check();
              if (Date.now() - progress > 45000)
                throw new Error(tx("Crew history could not finish loading. Try again."));
              let batch: Record<string, unknown>;
              try {
                // oxlint-disable-next-line no-await-in-loop -- polls the stream one batch at a time; each ack names the batch before
                batch = row(await request({ kind: "streamPoll", subscriptionId, ack: ack ?? null }));
              } catch (failure) {
                if (!(failure instanceof CrewChatError) || failure.status !== 409) throw failure;
                noProgress = group.cursor > after ? 0 : noProgress + 1;
                if (noProgress >= 3)
                  throw new Error(tx("Crew history could not finish loading. Try again."), { cause: failure });
                // oxlint-disable-next-line no-await-in-loop -- polls the stream one batch at a time; each ack names the batch before
                await restart();
                continue;
              }
              const generation = text(batch.generation, 128);
              if (
                !generation ||
                !Number.isSafeInteger(batch.batch) ||
                !Array.isArray(batch.events) ||
                batch.events.length > 200
              )
                throw invalid();
              if (ack && ack.generation !== generation) throw invalid();
              let nextPage = false;
              if (ack?.batch !== batch.batch)
                for (const value of batch.events) {
                  const event = row(value);
                  if (event.type === "error") {
                    nextPage = true;
                    break;
                  }
                  if (event.type === "replayed") {
                    if (count < 5000) group.complete = true;
                    else nextPage = true;
                  } else if (event.type === "event") {
                    const parsed = parseEvent(event);
                    if (!parsed.delta && acceptEvent(group, parsed)) {
                      count++;
                      progress = Date.now();
                    }
                  } else if (event.type !== "opened") throw invalid();
                }
              if (nextPage) {
                noProgress = group.cursor > after ? 0 : noProgress + 1;
                if (noProgress >= 3) throw new Error(tx("Crew history could not finish loading. Try again."));
                // oxlint-disable-next-line no-await-in-loop -- polls the stream one batch at a time; each ack names the batch before
                await restart();
              } else ack = { generation, batch: Number(batch.batch) };
              // oxlint-disable-next-line no-await-in-loop -- polls the stream one batch at a time; each ack names the batch before
              if (!group.complete) await new Promise<void>((resolve) => setTimeout(resolve, 250));
            }
            check();
            groups = [group, ...groups.filter((old) => old.id !== group.id)];
            error = "";
          } catch (failure) {
            fail(failure);
            throw failure;
          } finally {
            void backend
              .request(scope, { kind: "streamStop", subscriptionId }, new AbortController().signal)
              .catch(() => {});
            loadingEarlier = false;
            emit();
          }
        },
        close,
      };
    },
  };
}
