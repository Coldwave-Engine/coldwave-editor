#!/usr/bin/env python3
"""Coldwave branding and upstream maintenance. Python 3.9+, Git; no dependencies."""

import argparse
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid

sys.dont_write_bytecode = True
from fork_branding import audit_person_names, plan_branding


ROOT = Path(__file__).resolve().parents[1]
STATE_FILE = "coldwave-sync.json"
OPERATIONS = (
    "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge",
    "rebase-apply", "sequencer", "BISECT_START",
)


class MaintenanceError(Exception):
    pass


def git(*args, check=True):
    result = subprocess.run(
        ["git", *args], cwd=ROOT, text=True, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
    )
    if check and result.returncode:
        detail = result.stderr.strip() or result.stdout.strip()
        raise MaintenanceError(f"git {' '.join(args)} failed:\n{detail}")
    return result


def output(*args):
    return git(*args).stdout.strip()


def git_path(name):
    path = Path(output("rev-parse", "--git-path", name))
    return path if path.is_absolute() else ROOT / path


@contextmanager
def maintenance_lock():
    path = git_path("coldwave-maintenance.lock")
    try:
        handle = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as error:
        raise MaintenanceError(
            f"Another maintenance command holds {path}. If it crashed, verify that it is no longer "
            "running before removing this lock."
        ) from error
    try:
        with os.fdopen(handle, "w") as stream:
            stream.write(f"pid={os.getpid()}\n")
        yield
    finally:
        path.unlink(missing_ok=True)


def branch():
    return git("symbolic-ref", "--quiet", "--short", "HEAD", check=False).stdout.strip()


def active_operations():
    return [name for name in OPERATIONS if git_path(name).exists()]


def require_idle():
    active = active_operations()
    if active:
        raise MaintenanceError(
            f"Git operation already in progress: {', '.join(active)}. "
            "Finish it first; use 'continue' or 'abort' for a Coldwave sync."
        )


def require_clean():
    dirty = output("status", "--porcelain=v1", "--untracked-files=all")
    if dirty:
        raise MaintenanceError(
            "Working tree is not clean. Commit or stash your changes, including untracked files, first.\n" + dirty
        )


def read_state():
    path = git_path(STATE_FILE)
    if not path.exists():
        return None
    state = json.loads(path.read_text(encoding="utf-8"))
    required = {"original_branch", "original_head", "sync_branch", "upstream_head", "backup_ref"}
    if state.get("version") != 1 or not required.issubset(state):
        raise MaintenanceError(f"Unrecognized sync state in {path}; inspect it before continuing.")
    return state


def is_ancestor(ancestor, descendant):
    result = git("merge-base", "--is-ancestor", ancestor, descendant, check=False)
    if result.returncode not in (0, 1):
        raise MaintenanceError(result.stderr.strip())
    return result.returncode == 0


def require_shared_ancestor(head, incoming):
    result = git("merge-base", head, incoming, check=False)
    if result.returncode == 1:
        raise MaintenanceError(
            "Cannot sync: the fork and requested upstream commit have no shared ancestor. "
            "No review branch, recovery ref, or sync state was created. "
            "For an independent source import, review the baseline-delta strategy in FORK.md; "
            "do not force an unrelated-history merge."
        )
    if result.returncode:
        raise MaintenanceError(result.stderr.strip() or "Cannot verify shared upstream ancestry.")


def completed(state):
    if git_path("MERGE_HEAD").exists():
        return False
    # The review branch may have been removed after integration into the original branch.
    for name in (state["sync_branch"], state["original_branch"]):
        tip = git("rev-parse", "--verify", "refs/heads/" + name, check=False)
        if tip.returncode or tip.stdout.strip() == state["original_head"]:
            continue
        if is_ancestor(state["original_head"], tip.stdout.strip()) and is_ancestor(
            state["upstream_head"], tip.stdout.strip()
        ):
            return True
    return False


def write_atomic(path, data):
    content = data.encode("utf-8") if isinstance(data, str) else data
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o644
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(prefix=".coldwave-", dir=path.parent)
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(content)
        os.chmod(name, mode)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def apply_plan(plan):
    # Validate every destination before changing any file, including symlink parents.
    for relative in plan:
        path = ROOT / relative
        if Path(relative).is_absolute() or ".." in Path(relative).parts or ".git" in Path(relative).parts:
            raise MaintenanceError(f"Unsafe branding path: {relative}")
        if not path.resolve().is_relative_to(ROOT) or path.is_symlink():
            raise MaintenanceError(f"Branding cannot write through a symlink: {relative}")
    for relative, data in plan.items():
        write_atomic(ROOT / relative, data)


def print_plan(plan, dry_run=False):
    if not plan:
        print("Coldwave branding is current.")
        return
    print(f"{'Would update' if dry_run else 'Updated'} {len(plan)} branding files:")
    for path in sorted(plan):
        print(f"  {path}")


def rename(args):
    if not (args.check or args.dry_run):
        require_idle()
        state = read_state()
        if state and not completed(state):
            raise MaintenanceError("A sync is pending. Use 'continue' or 'abort' before branding separately.")
    elif output("ls-files", "--unmerged"):
        raise MaintenanceError("Resolve and stage the merge conflicts before checking branding.")
    plan = plan_branding(ROOT)
    if args.check or args.dry_run:
        print_plan(plan, dry_run=True)
        # After the plan there is nothing left to rewrite: what the audit still finds is a new
        # place the old name reaches a person, and needs a rule.
        leftover = [] if plan else audit_person_names(ROOT, output("ls-files").splitlines())
        for line in leftover:
            print("Old name where a person reads it: " + line)
        return 1 if args.check and (plan or leftover) else 0
    apply_plan(plan)
    print_plan(plan)
    if plan:
        print("Review with git diff, then commit the branding and maintenance files before syncing.")
    return 0


def validate_remote(remote, upstream_branch):
    remotes = output("remote").splitlines()
    if remote not in remotes or remote.startswith("-"):
        raise MaintenanceError(f"Remote {remote!r} is not configured. Available remotes: {', '.join(remotes) or 'none'}")
    if git("check-ref-format", "refs/heads/" + upstream_branch, check=False).returncode:
        raise MaintenanceError(f"Invalid upstream branch name: {upstream_branch!r}")


def finish_merge(state):
    if output("ls-files", "--unmerged"):
        raise MaintenanceError(
            "Merge conflicts need resolution. Edit the conflicted files, stage each resolution with git add, "
            "then run './coldwave continue'. To cancel, run './coldwave abort'."
        )
    if git("diff", "--quiet", check=False).returncode:
        raise MaintenanceError("Stage your resolved changes with git add before running './coldwave continue'.")
    plan = plan_branding(ROOT)
    apply_plan(plan)
    if plan:
        git("add", "--", *sorted(plan))
    print_plan(plan)
    print(f"\nSync ready for review on {state['sync_branch']}.")
    print("  git diff --cached --stat")
    print("  git diff --cached")
    print("  ./coldwave branding --check")
    print("Run the checks in AGENTS.md for the changes being merged, then git commit.")
    print(f"After review, merge this branch into {state['original_branch']}; push only when ready.")
    print(f"Recovery ref: {state['backup_ref']}")


def sync(args):
    state = read_state()
    if state and not completed(state):
        raise MaintenanceError("A Coldwave sync is already pending. Use 'status', 'continue', or 'abort'.")
    require_idle()
    current = branch()
    if not current:
        raise MaintenanceError("Detached HEAD: switch to your fork branch before syncing.")
    require_clean()
    validate_remote(args.remote, args.branch)
    # Validate the existing branding inputs before touching remote refs or creating a branch.
    plan = plan_branding(ROOT)
    url = output("remote", "get-url", args.remote)
    print(f"Upstream: {args.remote}/{args.branch} ({url})")
    print(f"Fork branch: {current}")
    if args.dry_run:
        print("Dry run: no fetch, file changes, branches, or refs will be written.")
        cached = git("rev-parse", "--verify", f"refs/remotes/{args.remote}/{args.branch}^{{commit}}", check=False)
        if cached.returncode == 0:
            require_shared_ancestor("HEAD", cached.stdout.strip())
            counts = output("rev-list", "--left-right", "--count", f"HEAD...{cached.stdout.strip()}").split()
            print(f"Cached comparison: {counts[0]} fork-only / {counts[1]} upstream-only commits (may be stale).")
        else:
            print("No cached upstream commit: shared ancestry must be checked after fetching.")
        print("Would fetch the requested branch without tags and verify shared ancestry before creating a review branch and recovery ref,")
        print("merge without committing, reapply Coldwave branding, and stage the result.")
        print(f"Current branding drift: {len(plan)} files.")
        return 0
    git("fetch", "--no-tags", "--", args.remote, "refs/heads/" + args.branch)
    incoming = output("rev-parse", "--verify", "FETCH_HEAD^{commit}")
    head = output("rev-parse", "HEAD")
    require_shared_ancestor(head, incoming)
    if state:
        git_path(STATE_FILE).unlink()
    if is_ancestor(incoming, head):
        if plan:
            raise MaintenanceError("No new upstream commits, but branding has drifted. Run './coldwave branding' and commit it.")
        print("Already contains the latest upstream commits; Coldwave branding is current.")
        return 0
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:8]
    sync_branch = "codex/sync-upstream-" + stamp
    backup = "refs/coldwave/backups/" + stamp
    state = {
        "version": 1, "original_branch": current, "original_head": head,
        "sync_branch": sync_branch, "upstream_head": incoming, "backup_ref": backup,
        "remote": args.remote, "upstream_branch": args.branch,
    }
    git("update-ref", backup, head, "")
    write_atomic(git_path(STATE_FILE), json.dumps(state, indent=2) + "\n")
    try:
        git("switch", "-c", sync_branch)
    except MaintenanceError:
        git_path(STATE_FILE).unlink()
        raise
    print(f"Review branch: {sync_branch}\nRecovery ref: {backup}", flush=True)
    merged = git("merge", "--no-ff", "--no-commit", incoming, check=False)
    if merged.returncode:
        if not git_path("MERGE_HEAD").exists() and not output("status", "--porcelain") and output("rev-parse", "HEAD") == head:
            git("switch", current)
            git_path(STATE_FILE).unlink()
        detail = merged.stdout.strip() + "\n" + merged.stderr.strip()
        raise MaintenanceError(
            f"Upstream merge stopped:\n{detail.strip()}\n"
            "Resolve conflicts, git add the resolutions, and run './coldwave continue', or './coldwave abort'."
        )
    finish_merge(state)
    return 0


def pending_state():
    state = read_state()
    if not state:
        raise MaintenanceError("No Coldwave sync is pending.")
    if completed(state):
        git_path(STATE_FILE).unlink()
        raise MaintenanceError("This sync has already been committed. Review or merge its branch; no pending merge was changed.")
    if branch() != state["sync_branch"]:
        raise MaintenanceError(f"Switch to {state['sync_branch']} before continuing or aborting this sync.")
    if output("rev-parse", "HEAD") != state["original_head"]:
        raise MaintenanceError("The sync branch moved unexpectedly; inspect it before continuing.")
    other = [name for name in active_operations() if name != "MERGE_HEAD"]
    if other:
        raise MaintenanceError(f"An unrelated Git operation is active: {', '.join(other)}")
    if git_path("MERGE_HEAD").exists() and output("rev-parse", "MERGE_HEAD") != state["upstream_head"]:
        raise MaintenanceError("The active merge is not the saved upstream sync; it was left unchanged.")
    return state


def continue_sync(_args):
    state = pending_state()
    if not git_path("MERGE_HEAD").exists():
        raise MaintenanceError("The saved merge is no longer active. Use 'abort' to leave the review branch.")
    finish_merge(state)
    return 0


def abort_sync(_args):
    state = pending_state()
    if git_path("MERGE_HEAD").exists():
        git("merge", "--abort")
    require_idle()
    require_clean()
    git("switch", state["original_branch"])
    git_path(STATE_FILE).unlink()
    print(f"Sync aborted; returned to {state['original_branch']}.")
    print(f"The review branch and recovery ref {state['backup_ref']} were retained.")
    return 0


def status(args):
    print(f"Coldwave maintenance\nRepository: {ROOT}\nBranch: {branch() or '(detached HEAD)'}")
    print(output("status", "--short", "--branch"))
    print("\nRemotes:")
    print(output("remote", "-v") or "  No remotes configured.")
    state = read_state()
    if state:
        print(f"\nSync: {'committed; ready to integrate' if completed(state) else 'pending'} on {state['sync_branch']}")
        print(f"Started from: {state['original_branch']} ({state['original_head'][:12]})")
        print(f"Recovery ref: {state['backup_ref']}")
    active = active_operations()
    if active:
        print(f"\nGit operation: {', '.join(active)}")
        print("Finish resolving/staging conflicts, then './coldwave continue'; or './coldwave abort'.")
    else:
        plan = plan_branding(ROOT)
        print(f"\nBranding: {'current' if not plan else str(len(plan)) + ' files need ./coldwave branding'}")
    if args.command == "doctor":
        print("\nMaintenance prerequisites: Python 3.9+ and Git are available.")
        print("Build prerequisites (optional for maintenance):")
        for binary in ("node", "pnpm", "cargo", "rustc"):
            print(f"  {binary}: {shutil.which(binary) or 'not installed / not on PATH'}")
        print("Use Node 22.18+ for the app. See AGENTS.md for build and runtime checks.")
    print("\nStatus is local only; './coldwave sync' fetches the current upstream branch.")
    return 0


def main():
    parser = argparse.ArgumentParser(
        prog="coldwave", description="Coldwave branding, upstream sync, and maintenance.",
        epilog="Needs Python 3.9+ and Git. Never auto-commits or pushes. See FORK.md.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    brand = commands.add_parser("branding", aliases=["rename"], help="apply or verify the Coldwave identity")
    mode = brand.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="list changes without writing")
    mode.add_argument("--check", action="store_true", help="exit 1 when branding needs reapplying")
    brand.set_defaults(run=rename)
    merge = commands.add_parser("sync", help="fetch upstream and prepare a branded merge for review")
    merge.add_argument("--remote", default="upstream", help="configured upstream remote (default: upstream)")
    merge.add_argument("--branch", default="main", help="upstream branch (default: main)")
    merge.add_argument("--dry-run", action="store_true", help="preview using local refs; no network or writes")
    merge.set_defaults(run=sync)
    commands.add_parser("continue", help="reapply branding after staging conflict resolutions").set_defaults(run=continue_sync)
    commands.add_parser("abort", help="abort the pending merge and return to the starting branch").set_defaults(run=abort_sync)
    commands.add_parser("status", help="show local branding, remotes, and sync state").set_defaults(run=status)
    commands.add_parser("doctor", help="show status and available build prerequisites").set_defaults(run=status)
    from fork_import import register
    register(commands, ROOT, MaintenanceError)
    from fork_install import register as register_install
    register_install(commands, ROOT, MaintenanceError)
    from fork_drift import register as register_drift
    register_drift(commands, ROOT, MaintenanceError)
    args = parser.parse_args()
    try:
        if Path(output("rev-parse", "--show-toplevel")).resolve() != ROOT:
            raise MaintenanceError("Run this tool from its own Git checkout.")
        readonly = args.command in ("status", "doctor", "import-status") or getattr(args, "dry_run", False) or getattr(args, "check", False)
        with nullcontext() if readonly else maintenance_lock():
            return args.run(args)
    except (MaintenanceError, ValueError, OSError, KeyError) as error:
        print(f"coldwave: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
