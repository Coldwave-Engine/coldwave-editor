import { tx } from "@/platform/i18n";
import type { AccountService } from "@/workbench/accountServices";
import { crewOrigin, notConnected } from "./chatProtocol";
import type { createCrewSurface } from "./store";

export function crewAccountService(surface: ReturnType<typeof createCrewSurface>): AccountService {
  return {
    id: "crew",
    label: "Crew",
    getSnapshot: () => {
      const { state, account } = surface.state.getState().status;
      const name =
        state === "ready" &&
        account &&
        account.length <= 256 &&
        [...account].every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
          ? account.trim() || null
          : null;
      return { name, connected: state === "ready" };
    },
    subscribe: (listener) => surface.state.subscribe(listener),
    statusText: () => {
      switch (surface.state.getState().status.state) {
        case "ready":
          return tx("Connected");
        case "signing-in":
          return tx("Connecting…");
        case "signed-out":
          return tx("Signed out");
        case "session-expired":
          return tx("Your Crew session has ended");
        case "sign-in-cancelled":
          return tx("Crew sign-in was cancelled");
        case "not-connected":
          return notConnected();
        case "unsupported":
          return tx("Crew requires macOS 14 or later");
        case "error":
          return tx("Connection unavailable");
        default:
          return tx("Open Crew");
      }
    },
    connectionLabel: () => tx("Crew connection"),
    actions: () =>
      surface.state.getState().status.state === "ready"
        ? [
            { id: "crew.account.devices", label: tx("My devices"), icon: "terminal" },
            { id: "crew.account.clients", label: tx("Connected clients"), icon: "plugin" },
            { id: "plugins.crew.account.settings", label: tx("Personal settings"), icon: "settings" },
            { id: "settings.appearance", label: tx("Theme"), icon: "settings" },
          ]
        : [],
    openAction: () =>
      surface.state.getState().status.state === "ready"
        ? { id: "crew.open", label: tx("Open") }
        : surface.state.getState().status.state === "not-connected"
          ? { id: "plugins.settings", label: tx("Open Settings") }
          : {
              id: "crew.signIn",
              label: tx("Sign in"),
              disabled: surface.state.getState().accountBusy || surface.state.getState().status.state === "signing-in",
            },
    signOutAction: () =>
      surface.state.getState().status.state === "ready"
        ? {
            id: "crew.signOut",
            label: tx("Sign out"),
            disabled: surface.state.getState().accountBusy,
          }
        : null,
    webUrl: () => crewOrigin() || null,
    refresh: () => surface.refresh(),
  };
}
