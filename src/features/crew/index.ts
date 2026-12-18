import { useEffect, useState } from "react";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { registerAccountService } from "@/workbench/accountServices";
import { crewAccountService } from "./accountConnection";
import { registerActions } from "@/platform/actions";
import { editorService, registerActivityAction, registerEditorKind, type EditorInput } from "@/workbench/contributions";
import { lazyComponent } from "@/ui";
import { crewSurface } from "./store";
import { CREW_KEY, CREW_KIND } from "./types";
import { registerAgentSessionReplacement } from "@/workbench/agentSessionReplacements";
import { registerAgentSessionAccessProvider, type AgentSessionAccessState } from "@/workbench/agentSessionAccess";
import { startCrewChat } from "./chat";

const CrewEditor = lazyComponent<{ input: EditorInput }>(() => import("./CrewEditor").then((m) => m.CrewEditor));
const LegacyCrewSession = lazyComponent(() => import("./LegacySession").then((m) => m.LegacyCrewSession));

function useActive() {
  const [active, setActive] = useState(() => editorService().activeInput?.()?.kind === CREW_KIND);
  useEffect(() => editorService().onActiveInputChange?.((input) => setActive(input?.kind === CREW_KIND)), []);
  return active;
}

export async function openCrew(path?: string) {
  await editorService().openInput({ kind: CREW_KIND, key: CREW_KEY }, { preview: false, focus: true });
  if (path) await crewSurface.open(path);
}

export function activate() {
  const denied: AgentSessionAccessState = { status: "denied", message: "Continue in Crew" };
  const matches = (provider: string) => /^coldwave-crew(?:-|$)/.test(provider);
  const account = registerAccountService(crewAccountService(crewSurface));
  void crewSurface.accountControls(true);
  void crewSurface.server();
  const dispose = [
    account,
    startCrewChat(() => openCrew()),
    () => {
      void crewSurface.accountControls(false);
    },
    useProject.subscribe((state, previous) => {
      if (state.project !== previous.project) void crewSurface.close().then(() => crewSurface.server());
    }),
    useRemote.subscribe((state, previous) => {
      if (state.session !== previous.session) void crewSurface.close().then(() => crewSurface.server());
    }),
    registerAgentSessionReplacement({
      id: "crew",
      matches: (provider, target) => matches(provider) || target?.providerId === "coldwave.crew",
      component: LegacyCrewSession,
    }),
    registerAgentSessionAccessProvider({
      id: "coldwave.crew",
      matches,
      getSnapshot: () => denied,
      subscribe: () => () => {},
      refresh: async () => denied,
      connect: () => openCrew(),
    }),
    registerEditorKind({
      kind: CREW_KIND,
      component: CrewEditor,
      title: () => "Crew",
      icon: () => "crew",
      tooltip: () => "Crew",
      keepAlive: true,
      restorable: true,
      singleton: true,
      onClose: () => {
        void crewSurface.close();
      },
    }),
    registerActions([
      { id: "crew.account.devices", title: "My devices", category: "Crew", run: () => openCrew("/devices") },
      {
        id: "crew.account.clients",
        title: "Connected clients",
        category: "Crew",
        run: () => openCrew("/native/clients"),
      },
      { id: "crew.signIn", title: "Sign in to Crew", category: "Crew", run: () => crewSurface.signIn() },
      { id: "crew.signOut", title: "Sign out of Crew", category: "Crew", run: () => crewSurface.signOut() },
      {
        id: "crew.open",
        title: "Open Crew",
        icon: "crew",
        category: "Crew",
        run: ({ arg }) => openCrew(typeof arg === "string" ? arg : undefined),
      },
      { id: "crew.reload", title: "Reload Crew", category: "Crew", run: () => crewSurface.reload() },
      ...[
        "plugins.crew.account.open",
        "plugins.crew.account.connect",
        "plugin.coldwave.crew.connect",
        "plugin.coldwave.crew.activity.open",
        "toolwindow.plugin.coldwave.crew.crew",
      ].map((id) => ({
        id,
        title: "Open Crew",
        category: "Crew",
        run: () => openCrew(),
      })),
      {
        id: "plugins.crew.account.settings",
        title: "Crew settings",
        category: "Crew",
        run: () => openCrew("/settings"),
      },
    ]),
    registerActivityAction({ id: "crew", title: "Crew", icon: "crew", action: "crew.open", useActive }),
  ];
  return () => {
    dispose.reverse().forEach((d) => d());
    void crewSurface.close();
  };
}
