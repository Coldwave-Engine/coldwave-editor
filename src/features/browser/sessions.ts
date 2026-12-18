import { create } from "zustand";
import { useProject } from "@/platform/project";
import { tx } from "@/platform/i18n";
import { confirm } from "@/workbench/messages";
import { browserBackend } from "./backend";
import { browserErrorText } from "./errors";
import type { BrowserHistoryEntry, BrowserClearResult } from "./types";

interface BrowserSessions {
  historyRevision: number;
  persistentProfiles: boolean | null;
  history: BrowserHistoryEntry[];
  query: string;
  loading: boolean;
  changing: boolean;
  error: string | null;
  notice: string | null;
}
const initial = (): BrowserSessions => ({
  historyRevision: 0,
  persistentProfiles: null,
  history: [],
  query: "",
  loading: false,
  changing: false,
  error: null,
  notice: null,
});
export const useBrowserSessions = create<BrowserSessions>(() => initial());
let owner = useProject.getState().project;
let revision = 0;
let search = 0;
let loading: Promise<void> | null = null;
let confirmation: AbortController | null = null;

export function resetBrowserSessions() {
  confirmation?.abort();
  confirmation = null;
  owner = useProject.getState().project;
  revision++;
  search++;
  loading = null;
  useBrowserSessions.setState(initial());
}
function scope() {
  if (owner !== useProject.getState().project) resetBrowserSessions();
  const project = owner;
  const version = revision;
  return () => !!project && owner === project && useProject.getState().project === project && revision === version;
}
export function invalidateBrowserHistory() {
  useBrowserSessions.setState((state) => ({ historyRevision: state.historyRevision + 1 }));
}
export async function loadBrowserSessions() {
  const current = scope();
  if (!current()) return;
  if (loading) return loading;
  if (useBrowserSessions.getState().persistentProfiles !== null) return;
  const task = (async () => {
    try {
      if (!browserBackend.available()) {
        if (current()) useBrowserSessions.setState({ persistentProfiles: false });
        return;
      }
      const capabilities = await browserBackend.capabilities();
      if (current())
        useBrowserSessions.setState({ persistentProfiles: capabilities.available && capabilities.persistentProfiles });
    } catch (error) {
      if (current()) useBrowserSessions.setState({ error: browserErrorText(error) });
    }
  })();
  loading = task;
  await task;
  if (loading === task) loading = null;
}
export async function searchBrowserHistory(query = useBrowserSessions.getState().query) {
  const current = scope();
  if (!current() || useBrowserSessions.getState().changing) return;
  const request = ++search;
  let normalized = "";
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const character of query) {
    const length = encoder.encode(character).byteLength;
    if (bytes + length > 256) break;
    normalized += character;
    bytes += length;
  }
  useBrowserSessions.setState({ query: normalized, loading: true, error: null, notice: null });
  try {
    const history = await browserBackend.history(normalized, 100);
    if (current() && request === search) useBrowserSessions.setState({ history });
  } catch (error) {
    if (current() && request === search) useBrowserSessions.setState({ error: browserErrorText(error) });
  } finally {
    if (current() && request === search) useBrowserSessions.setState({ loading: false });
  }
}
export async function deleteBrowserHistory(entryId: string) {
  const current = scope();
  if (!current() || useBrowserSessions.getState().changing) return;
  if (!useBrowserSessions.getState().history.some((entry) => entry.id === entryId)) return;
  search++;
  useBrowserSessions.setState({ changing: true, loading: false, error: null, notice: null });
  try {
    await browserBackend.deleteHistory(entryId);
    if (current()) {
      useBrowserSessions.setState((state) => ({ history: state.history.filter((entry) => entry.id !== entryId) }));
      useBrowserSessions.setState({ notice: tx("History entry removed.") });
    }
  } catch (error) {
    if (current()) useBrowserSessions.setState({ error: browserErrorText(error) });
  } finally {
    if (current()) useBrowserSessions.setState({ changing: false });
  }
}
async function clearWorkspace(kind: "history" | "sites"): Promise<BrowserClearResult | null> {
  const current = scope();
  if (!current() || useBrowserSessions.getState().changing || confirmation) return null;
  const controller = new AbortController();
  confirmation = controller;
  useBrowserSessions.setState({ changing: true, error: null, notice: null });
  try {
    const accepted = await confirm(
      kind === "sites"
        ? {
            title: tx("Clear workspace site data?"),
            message: tx(
              "Clear all cookies and site storage for this workspace, for all time? Remembered previews will close. Private previews and browsing history stay unchanged.",
            ),
            ok: tx("Clear site data"),
            signal: controller.signal,
          }
        : {
            title: tx("Clear workspace browsing history?"),
            message: tx(
              "Delete all browsing history for this workspace, for all time? Cookies and site storage stay unchanged.",
            ),
            ok: tx("Clear history"),
            signal: controller.signal,
          },
    );
    if (!accepted || !current()) return null;
    search++;
    useBrowserSessions.setState({ loading: false });
    if (kind === "sites") {
      const result = await browserBackend.clearSiteData();
      if (!current()) return null;
      useBrowserSessions.setState({ notice: tx("Workspace site data cleared.") });
      return result;
    }
    await browserBackend.clearHistory();
    if (current()) useBrowserSessions.setState({ history: [], notice: tx("Workspace browsing history cleared.") });
    return null;
  } catch (error) {
    if (current()) useBrowserSessions.setState({ error: browserErrorText(error) });
    return null;
  } finally {
    if (confirmation === controller) confirmation = null;
    if (current()) useBrowserSessions.setState({ changing: false });
  }
}
export function clearBrowserHistory() {
  return clearWorkspace("history");
}
export function clearBrowserSiteData() {
  return clearWorkspace("sites");
}
