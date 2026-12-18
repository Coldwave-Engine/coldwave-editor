export interface DisplayAgentBinding {
  providerId: string;
  targetId: string;
  projectSessionId: string;
  scopeEpoch: number;
  sessionId: string;
  controlEpoch: number;
  geometryRevision: number;
  frameSequence: number;
  width: number;
  height: number;
}
export type DisplayAgentAction = "click" | "scroll" | "text" | "key";
export interface DisplayAgentEvent extends DisplayAgentBinding {
  origin: "agent";
  eventSequence: number;
  actionId: string;
  action: DisplayAgentAction;
  phase: "pending" | "completed" | "failed";
  point?: { x: number; y: number };
}
export interface DisplayAgentSnapshot {
  binding: DisplayAgentBinding | null;
  activity: DisplayAgentEvent | null;
}
const identity = ["providerId", "targetId", "projectSessionId", "scopeEpoch", "sessionId", "controlEpoch"] as const;
const geometry = ["geometryRevision", "width", "height"] as const;
const same = (a: DisplayAgentBinding, b: DisplayAgentBinding) => identity.every((key) => a[key] === b[key]);
const sameGeometry = (a: DisplayAgentBinding, b: DisplayAgentBinding) => geometry.every((key) => a[key] === b[key]);
const integer = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const label = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 256;
function validBinding(value: DisplayAgentBinding): boolean {
  return (
    ["providerId", "targetId", "projectSessionId", "sessionId"].every((key) =>
      label(value[key as keyof DisplayAgentBinding]),
    ) &&
    ["scopeEpoch", "controlEpoch", "geometryRevision", "frameSequence", "width", "height"].every((key) =>
      integer(value[key as keyof DisplayAgentBinding]),
    ) &&
    value.geometryRevision > 0 &&
    value.frameSequence > 0 &&
    value.width > 0 &&
    value.height > 0 &&
    value.width <= 16384 &&
    value.height <= 16384
  );
}
function validEvent(value: unknown): value is DisplayAgentEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as DisplayAgentEvent;
  if (
    !validBinding(event) ||
    event.origin !== "agent" ||
    !integer(event.eventSequence) ||
    event.eventSequence < 1 ||
    !label(event.actionId) ||
    !["click", "scroll", "text", "key"].includes(event.action) ||
    !["pending", "completed", "failed"].includes(event.phase)
  )
    return false;
  if (event.action === "click" || event.action === "scroll") {
    return (
      !!event.point &&
      [event.point.x, event.point.y].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)
    );
  }
  return event.point === undefined;
}
/** Presentation only. The source must authenticate agent provenance in the host. */
export class DisplayAgentControl {
  private state: DisplayAgentSnapshot = { binding: null, activity: null };
  private listeners = new Set<() => void>();
  private blocked: DisplayAgentBinding | null = null;
  private sequence = 0;
  private sourceEpoch = 0;
  private disconnect: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(state: DisplayAgentSnapshot) {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
  private clearTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  bind(binding: DisplayAgentBinding | null) {
    if (binding && !validBinding(binding)) binding = null;
    const old = this.state.binding;
    if (!binding && old) this.blocked = old;
    if (!binding || !old || !same(old, binding)) {
      this.clearTimer();
      this.sequence = 0;
      this.publish({ binding: binding ? { ...binding } : null, activity: null });
      return;
    }
    if (binding.frameSequence < old.frameSequence) return;
    const keep = sameGeometry(old, binding);
    if (!keep) this.clearTimer();
    this.publish({ binding: { ...binding }, activity: keep ? this.state.activity : null });
  }
  /** Local takeover hides immediately and blocks this control epoch, even if late events arrive. */
  takeover() {
    this.blocked = this.state.binding;
    this.clearTimer();
    this.publish({ ...this.state, activity: null });
  }
  reset() {
    this.takeover();
    this.bind(null);
  }
  private receive(value: unknown) {
    const live = this.state.binding;
    if (
      !live ||
      !validEvent(value) ||
      !same(live, value) ||
      !sameGeometry(live, value) ||
      (this.blocked && same(this.blocked, value)) ||
      value.frameSequence > live.frameSequence ||
      value.eventSequence <= this.sequence
    )
      return;
    const previous = this.state.activity;
    if (
      value.phase !== "pending" &&
      (!previous ||
        previous.phase !== "pending" ||
        previous.actionId !== value.actionId ||
        previous.action !== value.action ||
        previous.frameSequence !== value.frameSequence ||
        previous.point?.x !== value.point?.x ||
        previous.point?.y !== value.point?.y)
    )
      return;
    // Frame and input channels can cross by one acknowledged frame without a geometry change.
    if (value.phase === "pending" && live.frameSequence - value.frameSequence > 1) return;
    this.sequence = value.eventSequence;
    this.clearTimer();
    const activity = { ...value, point: value.point ? { ...value.point } : undefined };
    this.publish({ ...this.state, activity });
    this.timer = setTimeout(
      () => {
        if (this.state.activity === activity) this.publish({ ...this.state, activity: null });
      },
      value.phase === "pending" ? 10000 : 1400,
    );
  }
  /** Connect only a caller-scoped host channel, never DOM messages or action arguments. */
  connect(subscribe: (receive: (event: unknown) => void) => () => void) {
    this.disconnect?.();
    const epoch = ++this.sourceEpoch;
    this.takeover();
    // A new source needs a new host control epoch; reconnect cannot revive a revoked lease.
    const off = subscribe((value) => {
      if (epoch === this.sourceEpoch) this.receive(value);
    });
    this.disconnect = off;
    return () => {
      if (epoch !== this.sourceEpoch) return;
      ++this.sourceEpoch;
      this.disconnect = undefined;
      off();
      this.takeover();
    };
  }
}
export const displayAgentControl = new DisplayAgentControl();
