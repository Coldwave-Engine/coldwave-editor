import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import type { CrewBounds, CrewStatus } from "@/bindings";
import { setCrewOrigin } from "./chatProtocol";

/** `not-connected`: no server is set in Settings, so nothing is opened or requested. */
export type CrewSurfaceStatus = Omit<CrewStatus, "state"> & { state: CrewStatus["state"] | "not-connected" };

type Backend = {
  server(): Promise<string>;
  open(path: string | null): Promise<CrewStatus>;
  status(): Promise<CrewStatus>;
  layout(bounds: CrewBounds): Promise<void>;
  signIn(): Promise<void>;
  reload(): Promise<void>;
  focus(): Promise<void>;
  close(): Promise<void>;
  theme(dark: boolean, tokens: Record<string, string>): Promise<void>;
  signOut(): Promise<void>;
  accountControls(enabled: boolean): Promise<void>;
};

export function createCrewSurface(backend: Backend) {
  const state = create<{ status: CrewSurfaceStatus; accountBusy: boolean }>(() => ({
    status: { state: "loading", account: null },
    accountBusy: false,
  }));
  const views = new Map<string, CrewBounds>();
  let queue: Promise<unknown> = Promise.resolve();
  let opened = false,
    automaticSignIn = false,
    generation = 0;
  let polling: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastBounds = "";
  let lastTheme: string | undefined;
  let accountControls = false;
  let statusRevision = 0;
  const publish = (status: CrewSurfaceStatus) => state.setState({ status });
  // Without a server the native surface is never opened, so no request leaves this machine.
  async function connected(epoch: number) {
    const server = await backend.server().catch(() => "");
    if (epoch !== generation) return false;
    setCrewOrigin(server);
    if (server) return true;
    if (!opened) publish({ state: "not-connected", account: null });
    return false;
  }
  const fail = () => publish({ state: "error", account: null });
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  };
  async function layout() {
    const bounds = [...views.values()].find((v) => v.visible) ?? [...views.values()][0];
    const next = bounds ?? { x: 0, y: 0, width: 1, height: 1, visible: false };
    const ready = ["ready", "access-required"].includes(state.getState().status.state);
    const applied = { ...next, visible: next.visible && ready };
    const stamp = JSON.stringify(applied);
    if (!opened || stamp === lastBounds || state.getState().status.state === "unsupported") return;
    await backend.layout(applied);
    lastBounds = stamp;
  }
  function schedulePoll() {
    clearTimeout(timer);
    timer = setTimeout(poll, 1000);
  }
  async function poll() {
    if (!opened) return;
    if (polling === generation || state.getState().accountBusy) {
      schedulePoll();
      return;
    }
    const epoch = generation;
    const revision = ++statusRevision;
    polling = epoch;
    try {
      const status = await backend.status();
      if (!opened || epoch !== generation || revision !== statusRevision) return;
      publish(status);
      if (["ready", "access-required", "session-expired", "sign-in-cancelled"].includes(status.state))
        automaticSignIn = true;
      if (status.state === "signed-out" && !automaticSignIn) {
        automaticSignIn = true;
        await backend.signIn();
        if (epoch === generation) publish({ state: "signing-in", account: null });
      }
      await enqueue(layout);
    } catch {
      if (epoch === generation && revision === statusRevision) fail();
    } finally {
      if (polling === epoch) polling = undefined;
      if (opened && epoch === generation) schedulePoll();
    }
  }
  function open(path: string | null = null) {
    const epoch = generation;
    return enqueue(async () => {
      if (epoch !== generation) return;
      if (opened && path === null) return;
      if (!opened && !(await connected(epoch))) return;
      const status = await backend.open(path);
      if (epoch !== generation) return;
      opened = true;
      // Crew remains usable if its optional account-footer adaptation is not ready.
      if (status.state !== "unsupported") await backend.accountControls(accountControls).catch(() => {});
      if (epoch !== generation) return;
      publish(status);
      lastBounds = "";
      await layout();
      if (!timer && status.state !== "unsupported") void poll();
    }).catch(() => {
      if (epoch === generation) fail();
    });
  }
  return {
    state,
    open,
    /** Reads the configured server so routes and accounts can report it before Crew is opened. */
    server() {
      const epoch = generation;
      return enqueue(() => connected(epoch)).catch(() => false);
    },
    async refresh() {
      if (!opened || polling === generation || state.getState().accountBusy) return;
      const epoch = generation;
      const revision = ++statusRevision;
      polling = epoch;
      try {
        const status = await backend.status();
        if (opened && epoch === generation && revision === statusRevision) publish(status);
      } catch {
        if (epoch === generation && revision === statusRevision) fail();
      } finally {
        if (polling === epoch) polling = undefined;
      }
    },
    accountControls(enabled: boolean) {
      accountControls = enabled;
      const epoch = generation;
      return enqueue(async () => {
        if (opened && epoch === generation && state.getState().status.state !== "unsupported")
          await backend.accountControls(enabled).catch(() => {});
      });
    },
    signOut() {
      if (!opened || state.getState().accountBusy) return Promise.resolve();
      const epoch = generation;
      automaticSignIn = true;
      statusRevision++;
      state.setState({ accountBusy: true });
      return enqueue(async () => {
        if (!opened || epoch !== generation) return;
        await backend.signOut();
        if (!opened || epoch !== generation) return;
        publish({ state: "signed-out", account: null });
        await layout();
      })
        .catch(() => {
          if (epoch === generation) fail();
        })
        .finally(() => {
          if (epoch === generation) state.setState({ accountBusy: false });
        });
    },
    theme(dark: boolean, tokens: Record<string, string> = {}) {
      const stamp = JSON.stringify([dark, tokens]);
      return enqueue(async () => {
        if (!opened || stamp === lastTheme || state.getState().status.state === "unsupported") return;
        await backend.theme(dark, tokens);
        lastTheme = stamp;
      }).catch(fail);
    },
    attach(id: string) {
      return () => {
        views.delete(id);
        void enqueue(layout).catch(fail);
      };
    },
    layout(id: string, bounds: CrewBounds) {
      views.set(id, bounds);
      return enqueue(layout).catch(fail);
    },
    signIn() {
      automaticSignIn = true;
      return enqueue(async () => {
        const epoch = generation;
        if (!opened) {
          if (!(await connected(epoch))) return;
          const status = await backend.open(null);
          if (epoch !== generation) return;
          opened = true;
          if (status.state !== "unsupported") await backend.accountControls(accountControls).catch(() => {});
          if (epoch !== generation) return;
        }
        await backend.signIn();
        if (epoch !== generation) return;
        publish({ state: "signing-in", account: null });
        await layout();
        if (!timer) void poll();
      }).catch(fail);
    },
    reload() {
      if (!opened) return open();
      return enqueue(async () => {
        publish({ state: "loading", account: null });
        await layout();
        await backend.reload();
      }).catch(fail);
    },
    focus: () =>
      enqueue(async () => {
        if (opened && ["ready", "access-required"].includes(state.getState().status.state)) await backend.focus();
      }).catch(fail),
    close() {
      generation++;
      statusRevision++;
      state.setState({ accountBusy: false });
      opened = false;
      clearTimeout(timer);
      timer = undefined;
      automaticSignIn = false;
      views.clear();
      lastBounds = "";
      lastTheme = undefined;
      publish({ state: "loading", account: null });
      return enqueue(() => backend.close()).catch(fail);
    },
  };
}

export const crewSurface = createCrewSurface({
  server: () => call(commands.crewServer()),
  open: (path) => call(commands.crewOpen(path, document.documentElement.dataset.theme !== "light")),
  status: () => call(commands.crewStatus()),
  layout: async (bounds) => {
    await call(commands.crewLayout(bounds));
  },
  signIn: async () => {
    await call(commands.crewSignIn());
  },
  reload: async () => {
    await call(commands.crewReload());
  },
  focus: async () => {
    await call(commands.crewFocus());
  },
  close: async () => {
    await call(commands.crewClose());
  },
  signOut: async () => {
    await call(commands.crewSignOut());
  },
  accountControls: async (enabled) => {
    await call(commands.crewAccountControls(enabled));
  },
  theme: async (dark, tokens) => {
    await call(commands.crewTheme(dark, tokens));
  },
});
