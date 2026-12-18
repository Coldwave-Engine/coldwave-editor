"""The variables with which git points a child process at one repository.

Git exports them to every hook. A program that then runs git "somewhere else" (a test
that builds a throwaway repository) works on the hook's repository instead: it has
committed test fixtures onto a real branch and set `core.bare` on a real checkout. So the
gate drops them before it runs anything, and the tests that build repositories refuse to
start while one is set.
"""
import os

# `git rev-parse --local-env-vars`, written out so that nothing has to run to know them.
LOCAL = (
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
    "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE",
    "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX",
    "GIT_SHALLOW_FILE", "GIT_COMMON_DIR", "GIT_NAMESPACE",
)


def inherited(env=None):
    """Names set in `env` that tie git to a repository chosen by whoever started us."""
    env = os.environ if env is None else env
    return sorted(k for k in env if k in LOCAL or k.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_")))


def drop(env=None):
    """Removes them from `env` (this process by default); returns what was removed."""
    env = os.environ if env is None else env
    names = inherited(env)
    for name in names:
        del env[name]
    return names


# What git sets for its own programs in a hook, which a run by hand has not: its folder of
# programs, the author of the commit being made, and, when git is Xcode's (a shim of xcrun),
# the macOS SDK and /usr/local's headers and libraries for every C and C++ compile. The gate
# runs as a run by hand does, so that its record of a hook's run serves a run by hand and the
# other way round (the engine's pre-push hook drops the same).
HOOKS = ("GIT_EXEC_PATH", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_AUTHOR_DATE")
XCODE = ("SDKROOT", "CPATH", "LIBRARY_PATH")


def drop_hooks(env=None, exec_path=None):
    """Removes from `env` (this process by default) what git sets for a hook's programs, and
    git's folder of programs from PATH; returns the names removed."""
    env = os.environ if env is None else env
    if exec_path is None:
        import subprocess

        exec_path = subprocess.run(["git", "--exec-path"], capture_output=True, text=True).stdout.strip()
    names = [name for name in HOOKS + (XCODE if "/Developer/" in exec_path else ()) if name in env]
    for name in names:
        del env[name]
    path = env.get("PATH", "").split(os.pathsep)
    if exec_path and exec_path in path:
        env["PATH"] = os.pathsep.join(part for part in path if part != exec_path)
        names.append("PATH's " + exec_path)
    return names


def refuse(what):
    names = inherited()
    if names:
        raise SystemExit(
            f"{what} builds throwaway repositories and will not run while git is pointed at a real one "
            f"({', '.join(names)} set). Run it through scripts/verify, or unset them."
        )
