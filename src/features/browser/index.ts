import { registerActions } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { lazyComponent, copyText } from "@/ui";
import { editorService, registerEditorKind, registerMenuGroup } from "@/workbench/contributions";
import { browserTabTooltip } from "./tabPreview";
import { BROWSER_KIND, type BrowserInputData } from "./types";
import { registerNativePluginView } from "@/workbench/nativePluginViews";
import {
  annotateBrowser,
  browserEntry,
  browserTask,
  captureBrowser,
  changeBrowserViewport,
  closeAllBrowsers,
  closeBrowser,
  inspectBrowser,
  navigateBrowser,
  selectBrowserNode,
  setBrowserNote,
  takeoverBrowser,
  toggleBrowserInspector,
  zoomBrowser,
  toggleBrowserDetails,
  startBrowserRun,
  stopBrowserRun,
  claimBrowserView,
  resumeBrowser,
  toggleBrowserSessions,
  invalidateBrowserTargets,
  useBrowsers,
} from "./store";
import { activateBrowserContext, attachBrowserContext } from "./context";
import {
  loadBrowserSessions,
  useBrowserSessions,
  searchBrowserHistory,
  deleteBrowserHistory,
  clearBrowserHistory,
  clearBrowserSiteData,
  resetBrowserSessions,
} from "./sessions";

interface BrowserActionArg extends BrowserInputData {
  key?: string;
  width?: number;
  height?: number;
  zoom?: number;
  elementRef?: string;
  note?: string;
  configId?: string;
  viewId?: string;
  query?: string;
  entryId?: string;
}
function arg(value: unknown): BrowserActionArg {
  return value && typeof value === "object" ? (value as BrowserActionArg) : {};
}
function key(value: unknown): string | null {
  const requested = arg(value).key;
  if (requested !== undefined) return browserEntry(requested) ? requested : null;
  const active = editorService().activeInput?.();
  return active?.kind === BROWSER_KIND ? active.key : null;
}
async function openBrowser(data: BrowserInputData = {}): Promise<void> {
  if (useRemote.getState().session) throw new Error(tx("Browser Preview is available for local projects only."));
  await editorService().openInput(
    { kind: BROWSER_KIND, key: "browser:" + crypto.randomUUID(), data, retainInRecentlyClosed: false },
    { focus: true },
  );
}
const nextLayout = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

export function activate(): () => void {
  const workspaceOperations = [
    { id: "browser.loadSessions", title: "Load preview sessions", run: () => loadBrowserSessions() },
    { id: "browser.refreshHistory", title: "Refresh history", run: () => searchBrowserHistory() },
    {
      id: "browser.searchHistory",
      title: "Search browsing history",
      run: (a: BrowserActionArg) => searchBrowserHistory(a.query ?? ""),
    },
    {
      id: "browser.deleteHistory",
      title: "Delete history entry",
      run: (a: BrowserActionArg) => (a.entryId ? deleteBrowserHistory(a.entryId) : undefined),
    },
    {
      id: "browser.reopenHistory",
      title: "Reopen history entry",
      run: (a: BrowserActionArg) => {
        const entry = useBrowserSessions.getState().history.find((item) => item.id === a.entryId);
        return entry ? openBrowser({ url: entry.url }) : undefined;
      },
    },
    { id: "browser.clearHistory", title: "Clear history", run: () => clearBrowserHistory() },
    {
      id: "browser.clearSiteData",
      title: "Clear site data",
      run: async () => {
        const result = await clearBrowserSiteData();
        if (!result) return;
        const keys = Object.values(useBrowsers.getState().entries)
          .filter((entry) => entry.target && result.closedTargetIds.includes(entry.target.handle.targetId))
          .map((entry) => entry.key);
        invalidateBrowserTargets(result.closedTargetIds);
        // oxlint-disable-next-line no-await-in-loop -- tabs close one at a time; each close may ask the person
        for (const key of keys) await editorService().closeInput?.(key);
      },
    },
  ];
  const operations = [
    { id: "browser.back", title: "Back", run: (k: string) => navigateBrowser(k, { type: "back" }) },
    { id: "browser.forward", title: "Forward", run: (k: string) => navigateBrowser(k, { type: "forward" }) },
    { id: "browser.reload", title: "Reload preview", run: (k: string) => navigateBrowser(k, { type: "reload" }) },
    {
      id: "browser.navigate",
      title: "Navigate preview",
      run: (k: string, a: BrowserActionArg) => navigateBrowser(k, { type: "url", url: a.url ?? "" }),
    },
    {
      id: "browser.device",
      title: "Responsive viewport",
      run: (k: string) => {
        const entry = browserEntry(k);
        if (entry) changeBrowserViewport(k, { ...entry.viewport, enabled: !entry.viewport.enabled });
      },
    },
    {
      id: "browser.resize",
      title: "Resize preview",
      run: (k: string, a: BrowserActionArg) => {
        const entry = browserEntry(k);
        if (
          entry &&
          Number.isInteger(a.width) &&
          Number.isInteger(a.height) &&
          a.width! >= 160 &&
          a.width! <= 4096 &&
          a.height! >= 160 &&
          a.height! <= 4096
        )
          changeBrowserViewport(k, { enabled: true, width: a.width!, height: a.height! });
      },
    },
    {
      id: "browser.rotate",
      title: "Rotate viewport",
      run: (k: string) => {
        const entry = browserEntry(k);
        if (entry)
          changeBrowserViewport(k, { ...entry.viewport, width: entry.viewport.height, height: entry.viewport.width });
      },
    },
    { id: "browser.zoom", title: "Page zoom", run: (k: string, a: BrowserActionArg) => zoomBrowser(k, a.zoom ?? 1) },
    {
      id: "browser.inspect",
      title: "Inspect and annotate",
      run: async (k: string) => {
        const entry = browserEntry(k);
        const show = !entry?.inspector;
        toggleBrowserInspector(k, show);
        if (show) {
          await nextLayout();
          await inspectBrowser(k);
        }
      },
    },
    { id: "browser.refreshInspection", title: "Refresh inspection", run: (k: string) => inspectBrowser(k) },
    { id: "browser.closeInspector", title: "Close inspector", run: (k: string) => toggleBrowserInspector(k, false) },
    {
      id: "browser.capture",
      title: "Capture preview",
      run: async (k: string) => {
        toggleBrowserInspector(k, true);
        await nextLayout();
        await captureBrowser(k);
      },
    },
    {
      id: "browser.selectNode",
      title: "Select preview element",
      run: (k: string, a: BrowserActionArg) => selectBrowserNode(k, a.elementRef ?? ""),
    },
    {
      id: "browser.note",
      title: "Edit preview annotation",
      run: (k: string, a: BrowserActionArg) => setBrowserNote(k, a.note ?? ""),
    },
    { id: "browser.annotate", title: "Highlight element", run: (k: string) => annotateBrowser(k) },
    { id: "browser.resume", title: "Allow agent control", run: (k: string) => resumeBrowser(k) },
    { id: "browser.takeover", title: "Take control", run: (k: string) => takeoverBrowser(k) },
    {
      id: "browser.attach",
      title: "Attach to draft",
      run: (k: string) => browserTask(k, () => attachBrowserContext(k)),
    },
    { id: "browser.sessions", title: "Sessions and history", run: (k: string) => toggleBrowserSessions(k) },
    {
      id: "browser.newPrivate",
      title: "New private preview",
      run: (k: string) =>
        openBrowser({
          url: browserEntry(k)?.target?.url ?? browserEntry(k)?.source.url,
          path: browserEntry(k)?.target ? undefined : browserEntry(k)?.source.path,
          mode: "private",
        }),
    },
    {
      id: "browser.newRemembered",
      title: "New remembered preview",
      run: (k: string) =>
        openBrowser({
          url: browserEntry(k)?.target?.url ?? browserEntry(k)?.source.url,
          path: browserEntry(k)?.target ? undefined : browserEntry(k)?.source.path,
          mode: "workspace",
        }),
    },
    { id: "browser.details", title: "Preview details", run: (k: string) => toggleBrowserDetails(k) },
    {
      id: "browser.showHere",
      title: "Show preview here",
      run: (k: string, a: BrowserActionArg) => (a.viewId ? claimBrowserView(k, a.viewId) : undefined),
    },
    {
      id: "browser.run",
      title: "Run and preview",
      run: (k: string, a: BrowserActionArg) => (a.configId ? startBrowserRun(k, a.configId) : undefined),
    },
    { id: "browser.stopRun", title: "Stop owned run", run: (k: string) => stopBrowserRun(k) },
    {
      id: "browser.copyUrl",
      title: "Copy URL",
      run: (k: string) => {
        const url = browserEntry(k)?.target?.url;
        return url ? copyText(url) : undefined;
      },
    },
  ];
  const disposers = [
    activateBrowserContext(),
    registerNativePluginView(
      "browser.workspace",
      lazyComponent(() => import("./BrowserWorkspace").then((m) => m.BrowserWorkspace)),
    ),
    registerEditorKind({
      kind: BROWSER_KIND,
      component: lazyComponent(() => import("./BrowserEditor").then((m) => m.BrowserEditor)),
      title: (input) => browserEntry(input.key)?.target?.title || tx("Browser"),
      icon: () => "browser-preview",
      tooltip: (input) => browserTabTooltip(browserEntry(input.key)),
      keepAlive: true,
      restorable: false,
      onClose: (input) => {
        void closeBrowser(input.key);
      },
    }),
    registerActions([
      {
        id: "browser.open",
        title: "Open Browser",
        description: "Open an isolated local app preview in the editor",
        category: "View",
        icon: "browser-preview",
        when: "projectOpen",
        run: ({ arg: value }) => openBrowser(typeof value === "string" ? { url: value } : arg(value)),
      },
      {
        id: "browser.previewFile",
        title: "Preview HTML in Browser",
        category: "View",
        icon: "browser-preview",
        when: "projectOpen",
        hidden: true,
        run: ({ arg: value }) => (typeof value === "string" ? openBrowser({ path: value }) : undefined),
      },
      ...workspaceOperations.map((operation) => ({
        id: operation.id,
        title: operation.title,
        category: "View",
        hidden: true,
        when: "projectOpen",
        run: ({ arg: value }: { arg?: unknown }) => {
          if (!useProject.getState().project) return;
          if (useRemote.getState().session)
            throw new Error(tx("Browser Preview is available for local projects only."));
          return operation.run(arg(value));
        },
      })),
      ...operations.map((operation) => ({
        id: operation.id,
        title: operation.title,
        category: "View",
        hidden: true,
        when: "projectOpen",
        run: ({ arg: value }: { arg?: unknown }) => {
          const k = key(value);
          return k ? operation.run(k, arg(value)) : undefined;
        },
      })),
    ]),
    registerMenuGroup({
      id: "browser.preview",
      menus: ["editor", "projectView"],
      order: 6,
      items: (_menu, { paths, dirs }) =>
        paths.length === 1 && !dirs?.[0] && /\.html?$/i.test(paths[0]!)
          ? [{ kind: "action", action: "browser.previewFile", arg: paths[0] }]
          : [],
    }),
    useProject.subscribe((state, previous) => {
      if (state.project !== previous.project) {
        resetBrowserSessions();
        void closeAllBrowsers();
      }
    }),
  ];
  return () => {
    disposers.reverse().forEach((dispose) => dispose());
    resetBrowserSessions();
    void closeAllBrowsers();
  };
}
