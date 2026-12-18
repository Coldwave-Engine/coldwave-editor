/**
 * The stubbed game's folder as a repository, for the specs of what a game shows of source
 * control: branch `main` tracking `origin/main`, one commit not pushed yet ("note", which
 * changed main.luau), nothing to bring in, a second local branch (`tune-jump`) and a pre-push
 * hook. With `pushed`, nothing waits to be pushed. Call after `stubDesktop` and before the
 * game is detected.
 */
import type { Page } from "@playwright/test";

export const UNPUSHED = { id: "bf1e6fae0c0ffee0bf1e6fae0c0ffee0bf1e6fae", summary: "note", file: "main.luau" };

export async function stubGameRepository(page: Page, options: { pushed?: boolean } = {}): Promise<void> {
  await page.evaluate(
    async ({ unpushed, pushed }) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const root: string = useProject.getState().project.root;
      const outgoing = {
        remote: "origin",
        branch: "main",
        reference: "refs/remotes/origin/main",
        count: pushed ? 0 : 1,
      };
      const info = {
        head: "main",
        headCommit: unpushed.id,
        upstream: "origin/main",
        upstreamTracking: { remote: "origin", branch: "main" },
        ahead: pushed ? 0 : 1,
        behind: 0,
        outgoing,
        operation: null,
      };
      const branch = (name: string, remote: boolean, current = false) => ({
        name,
        remote,
        current,
        upstream: remote ? null : "origin/main",
        ahead: current && !pushed ? 1 : 0,
        behind: 0,
        outgoing: current ? outgoing : null,
        lastCommitMs: null,
        commit: unpushed.id,
      });
      const commit = {
        id: unpushed.id,
        shortId: unpushed.id.slice(0, 8),
        parents: ["1111111111111111111111111111111111111111"],
        author: "Ada",
        email: "ada@example.invalid",
        timeMs: Date.UTC(2026, 10, 25, 21, 5, 8),
        summary: unpushed.summary,
        message: unpushed.summary,
        refs: ["HEAD", "main"],
      };
      const selection = { remote: "origin", branch: "main" };
      const h = window.__ipc.handlers;
      h.vcs_roots = () => [{ root, operation: null, head: "main", headCommit: unpushed.id, hasRemotes: true }];
      h.vcs_branch_info = () => info;
      h.vcs_status = () => [];
      h.vcs_branches = () => [branch("main", false, true), branch("tune-jump", false), branch("origin/main", true)];
      h.vcs_remotes = () => [{ name: "origin", url: "https://example.invalid/game.git" }];
      h.vcs_config_get = () => null;
      h.vcs_revision_files = () => [unpushed.file];
      h.vcs_has_hook = () => true;
      h.vcs_log = () => (pushed ? [] : [commit]);
      h.vcs_commit_files = () => [{ path: unpushed.file, kind: "modified", oldPath: null }];
      h.vcs_push_target_choices = () => ({
        branch: "main",
        destination: { selection, setUpstream: false },
        destinations: [{ selection, setUpstream: false }],
      });
      const vcsModule = "/src/features/vcs/store.ts";
      const { useVcs, refreshNow } = await import(/* @vite-ignore */ vcsModule);
      useVcs.setState({ available: true, root, repo: root, branchesLoaded: false, stashesLoaded: false });
      await refreshNow();
    },
    { unpushed: UNPUSHED, pushed: options.pushed === true },
  );
}

/** Opens one of the editor's own source control dialogs the way its action does. */
export async function openRepositoryDialog(page: Page, which: "showPushDialog" | "showUpdateDialog"): Promise<void> {
  await page.evaluate(async (which) => {
    const path = "/src/features/vcs/remoteUi.tsx";
    const remote = await import(/* @vite-ignore */ path);
    await remote[which]();
  }, which);
}
