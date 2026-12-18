"""Explicit-base source imports. Candidate history remains company-owned."""

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import uuid

import fork_ours
from fork_seams import KEPT_OURS, LAZY_SPLIT_TARGETS, SHARED_CONTRACTS, seam_for

MANIFEST = ".coldwave/upstream-import.json"
STATE = "coldwave-import/state.json"
SHA = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
OPERATIONS = ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer")

GENERATED_RESET_TO_TARGET = {
    "Cargo.lock": "cargo metadata --manifest-path Cargo.toml >/dev/null && cargo metadata --manifest-path src-tauri/Cargo.toml >/dev/null",
    "src/bindings.ts": "cargo test --manifest-path src-tauri/Cargo.toml --test export_bindings",
    "src-tauri/tests/commands.snap": "INSTA_UPDATE=always cargo test --manifest-path src-tauri/Cargo.toml --test export_bindings",
}

MANIFEST_JSON = {
    # The keys that say who we are; every other key follows the three-way rule.
    "package.json": ("name",),
    "src-tauri/tauri.conf.json": ("productName", "identifier"),
}
EXTENSION_MANIFEST = "crates/ide-extension/src/manifest.rs"
LOCALE_TEXT = "src/platform/locales/text/"
ENGINE_VERSION_RE = re.compile(r'(pub const ENGINE_VERSION:\s*&str\s*=\s*")([^"]+)(";)')
# A catalog entry of ours that carries one of these stays ours when upstream adds the same key.
LOCALE_TERMS = ("Coldwave", "coldwave", "Studio", "Crew", "Atelier", "Brief", "Ledger", "Device Preview")
# What upstream's plugin interface is built from; a change there asks for a rebuild of the bundled plugins.
PLUGIN_INTERFACE = ("wit", "sdk/rust/openidea-plugin")
BUNDLED_PLUGINS = "plugins/company/"
# A checked-in build of one of upstream's plugins or plugin fixtures, and the fingerprint of
# the sources it was built from. Ours differ from upstream's because the sources are branded.
BUILT_COMPONENT = re.compile(r"((?:plugins/official|crates/ide-plugin/tests/fixtures)/[^/]+)/dist/plugin\.wasm(?:\.sources)?\Z")
REBUILD_COMPONENTS = "plugins/build.sh"


def classify_conflict_path(path, stages_by_path):
    stages = {s["stage"] for s in stages_by_path.get(path, ())}
    if path in GENERATED_RESET_TO_TARGET:
        return ("generated-or-lockfile", f"Auto-resolvable via import-autofix; regenerate with `{GENERATED_RESET_TO_TARGET[path]}`")
    if BUILT_COMPONENT.match(path):
        return ("built-plugin-component", f"Auto-resolvable via import-autofix: upstream's build is staged (or our removal of the plugin kept), then `{REBUILD_COMPONENTS}` builds it from our sources")
    if path.startswith("src/platform/locales/text/") and path.endswith(".json"):
        return ("json-locale-catalog", "Auto-resolvable via import-autofix 3-way dictionary merge + `./coldwave branding`")
    if path.startswith("src-tauri/capabilities/") and path.endswith(".json"):
        return ("json-capability-permissions", "Auto-resolvable via import-autofix 3-way permission union")
    if path in MANIFEST_JSON or path == EXTENSION_MANIFEST:
        return ("manifest-version-or-config", "Auto-resolvable via import-autofix 3-way manifest merge: upstream's additions, our version, name and identifier")
    if path in LAZY_SPLIT_TARGETS:
        return ("lazy-wrapper-split", f"Keep wrapper boundary; transfer upstream delta `git diff BASE..TARGET -- {path}` into `{LAZY_SPLIT_TARGETS[path]}`")
    if 3 not in stages and 2 in stages:
        return ("modify-delete-refactor", "Deleted/moved upstream while modified in company; transfer company behavior to new upstream location before `git rm`")
    if path.endswith((".test.ts", ".test.tsx", ".spec.ts")) or "/tests/" in path or path.endswith("/tests.rs"):
        return ("append-at-eof-test", "Extract company-only test cases into a dedicated `company_*.rs` / `*.company.test.ts` file to eliminate future EOF collisions")
    if path.startswith(("crates/ide-agent/", "src/features/agents/")):
        return ("agents-composer-inline", "Crew / shared composer route hook; preserve single-composer & session-resume invariants")
    return ("shared-hook-or-branding", "Check if branding-only via `import-autofix`; otherwise keep narrowest delegation hook into company-owned module")


def summarize_conflicts(stages):
    by_path = {}
    for stage in stages:
        by_path.setdefault(stage["path"], []).append(stage)
    items = []
    buckets = {}
    for path in sorted(by_path):
        category, guidance = classify_conflict_path(path, by_path)
        item = {"path": path, "category": category, "stages": sorted(s["stage"] for s in by_path[path]), "guidance": guidance}
        seam = seam_for(path)
        if seam:
            item["seam"] = {"surface": seam[0], "owner": seam[1], "contract": seam[2], "verify": seam[3]}
        items.append(item)
        buckets[category] = buckets.get(category, 0) + 1
    return {"total": len(items), "byCategory": buckets, "items": items}


def _rebrand_locale_value(val):
    return val.replace("OpenIDEA", "Coldwave").replace("openidea", "coldwave")


def _has_own_term(val):
    return any(term in val for term in LOCALE_TERMS)


def _merge_locale_catalog_3way(base_bytes, branded_base_bytes, company_bytes, target_bytes):
    base_obj = json.loads(base_bytes.decode("utf-8"))
    branded_base_obj = json.loads(branded_base_bytes.decode("utf-8")) if branded_base_bytes is not None else base_obj
    company_obj = json.loads(company_bytes.decode("utf-8"))
    target_obj = json.loads(target_bytes.decode("utf-8"))
    for obj in (base_obj, branded_base_obj, company_obj, target_obj):
        if not isinstance(obj, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in obj.items()):
            return None
    merged = dict(target_obj)
    branded_key_of = dict(zip(base_obj, branded_base_obj)) if len(branded_base_obj) == len(base_obj) else {}
    # Handle keys removed by company (only if upstream did not modify them; removed on both
    # sides is no clash)
    for key, b_val in base_obj.items():
        if key not in company_obj:
            if key not in branded_base_obj and branded_key_of.get(key, key) in company_obj:
                # The branding step renamed it, not us: upstream's entry stays, for the step to rename.
                continue
            # Under its branded key too we took it out (a targeted rule words the source otherwise):
            # it goes like any key of upstream's we removed.
            if key in target_obj and target_obj[key] != b_val:
                return None
            merged.pop(key, None)
    # A key the branding step wrote (one of upstream's, renamed) is left to the branding step,
    # which writes it again from upstream's text when that text is still there; when upstream
    # reworded or removed the string, it goes. A value of ours that is not the branding's stays.
    branding_written = {key for key in branded_base_obj if key not in base_obj}
    # A wording of ours for a key the branding step wrote replaces upstream's string: upstream's
    # key, kept above for the step to rename, would be renamed onto ours and clash there. It goes
    # while upstream's text is still the base's; a string upstream changed is not the tool's.
    if len(branded_base_obj) == len(base_obj):
        upstream_key_of = dict(zip(branded_base_obj, base_obj))
        for key in branding_written:
            source = upstream_key_of[key]
            if key not in company_obj or company_obj[key] == branded_base_obj[key] or source in company_obj:
                continue
            if source in target_obj and target_obj[source] != base_obj[source]:
                return None
            merged.pop(source, None)
    # Apply company-added or company-semantically-modified keys
    for key, c_val in company_obj.items():
        if key in branding_written and c_val == branded_base_obj[key]:
            continue
        if key not in base_obj:
            if key in target_obj:
                u_val = target_obj[key]
                if u_val == c_val or _rebrand_locale_value(u_val) == c_val:
                    merged[key] = c_val
                    continue
                # Both sides added the key. Ours was a provisional wording of a general string
                # unless it names something of ours; upstream's is then the one to keep.
                if not _has_own_term(c_val) and not _has_own_term(key):
                    merged[key] = u_val
                    continue
                return None
            merged[key] = c_val
        else:
            b_branded_val = branded_base_obj.get(key, base_obj[key])
            company_changed_semantically = (c_val != b_branded_val) and (c_val != base_obj[key])
            if company_changed_semantically:
                if key not in target_obj:
                    return None
                u_val = target_obj[key]
                if u_val != base_obj[key] and u_val != c_val and _rebrand_locale_value(u_val) != c_val:
                    return None
                merged[key] = c_val
    return (json.dumps(merged, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def _catalog_keys_we_removed(catalogs):
    """Upstream's keys that our side took out of every catalog that carried them.

    `catalogs` holds one (base, branded base, company) triple of objects per catalog both
    sides have. A key our branding renames counts as kept while the renamed key is ours;
    where the renamed key cannot be told, the key counts as kept.
    """
    removed, kept = set(), set()
    for base_obj, branded_obj, company_obj in catalogs:
        # Branding rewrites keys where they stand and adds its own after them: entry for entry,
        # as long as every key it left alone is still at its place.
        ours_for = dict(zip(base_obj, branded_obj))
        if len(ours_for) != len(base_obj) or any(key != ours and key in branded_obj for key, ours in ours_for.items()):
            ours_for = None
        for key in base_obj:
            ours = ours_for[key] if ours_for else (key if key in branded_obj else None)
            (kept if ours is None or ours in company_obj else removed).add(key)
    return removed - kept


def _prune_new_locale_catalog(target_bytes, removed):
    """A catalog upstream adds, without the keys we removed from the catalogs we already had.

    Those keys are texts our source no longer says (reworded, or of a part we do not carry);
    in the catalogs we had, the three-way merge keeps them out. None when nothing is dropped.
    """
    target_obj = json.loads(target_bytes.decode("utf-8"))
    if not isinstance(target_obj, dict) or not any(key in removed for key in target_obj):
        return None
    kept = {key: value for key, value in target_obj.items() if key not in removed}
    return (json.dumps(kept, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def _merge_json_dict_3way(base_obj, company_obj, target_obj, company_owned_keys=()):
    """Three-way merge of JSON objects, None where both sides changed one value differently.

    Lists and scalars are whole values. `version` is ours: the editor numbers its own
    releases, and an import never moves it.
    """
    if not all(isinstance(o, dict) for o in (base_obj, company_obj, target_obj)):
        return None
    merged = {}
    key_order = list(target_obj.keys()) + [k for k in company_obj.keys() if k not in target_obj]
    for key in key_order:
        in_b, in_c, in_u = key in base_obj, key in company_obj, key in target_obj
        b_v, c_v, u_v = base_obj.get(key), company_obj.get(key), target_obj.get(key)
        if key in company_owned_keys and in_c:
            merged[key] = c_v
            continue
        if key == "version" and isinstance(u_v, str) and isinstance(c_v, str):
            merged[key] = c_v
            continue
        if in_b and not in_c:
            if in_u and u_v != b_v:
                return None
            continue
        if in_b and not in_u:
            if c_v != b_v:
                return None
            continue
        if not in_b:
            if in_c and in_u and c_v != u_v:
                if isinstance(c_v, dict) and isinstance(u_v, dict):
                    sub = _merge_json_dict_3way({}, c_v, u_v)
                    if sub is None:
                        return None
                    merged[key] = sub
                    continue
                return None
            merged[key] = c_v if in_c else u_v
            continue
        if c_v == b_v:
            merged[key] = u_v
        elif u_v == b_v or c_v == u_v:
            merged[key] = c_v
        elif isinstance(b_v, dict) and isinstance(c_v, dict) and isinstance(u_v, dict):
            sub = _merge_json_dict_3way(b_v, c_v, u_v)
            if sub is None:
                return None
            merged[key] = sub
        else:
            return None
    return merged


def _merge_manifest_json_3way(path, base_bytes, company_bytes, target_bytes):
    objs = [json.loads(raw.decode("utf-8")) for raw in (base_bytes, company_bytes, target_bytes)]
    merged = _merge_json_dict_3way(*objs, company_owned_keys=MANIFEST_JSON[path])
    if merged is None:
        return None
    return (json.dumps(merged, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def _merge_extension_manifest_3way(base_bytes, company_bytes, target_bytes):
    b_txt, c_txt, u_txt = (raw.decode("utf-8") for raw in (base_bytes, company_bytes, target_bytes))
    b_m, c_m, u_m = (ENGINE_VERSION_RE.search(txt) for txt in (b_txt, c_txt, u_txt))
    if not (b_m and c_m and u_m) or c_m.group(2) != b_m.group(2):
        return None
    # Only when the version is the one thing upstream changed in the file.
    bump = lambda txt: ENGINE_VERSION_RE.sub(lambda m: m.group(1) + u_m.group(2) + m.group(3), txt, count=1)
    if bump(b_txt) != u_txt:
        return None
    return bump(c_txt).encode("utf-8")


def _merge_string_list_3way(base_list, company_list, target_list):
    if not all(isinstance(lst, list) and all(isinstance(x, str) for x in lst) for lst in (base_list, company_list, target_list)):
        return None
    out = list(target_list)
    for removed in (x for x in base_list if x not in company_list):
        if removed in out:
            out.remove(removed)
    for item in company_list:
        if item not in base_list and item not in out:
            out.append(item)
    return out


def _merge_capability_3way(base_bytes, company_bytes, target_bytes):
    base_obj = json.loads(base_bytes.decode("utf-8"))
    company_obj = json.loads(company_bytes.decode("utf-8"))
    target_obj = json.loads(target_bytes.decode("utf-8"))
    for obj in (base_obj, company_obj, target_obj):
        if not isinstance(obj, dict) or not isinstance(obj.get("permissions"), list):
            return None
    # We scope a capability by "webviews" where upstream writes "windows", so that a child
    # webview inside one of those windows does not inherit it. What upstream adds to its
    # "windows" list is merged into our "webviews" list.
    windows_to_webviews = (
        isinstance(base_obj.get("windows"), list)
        and "webviews" not in base_obj
        and "windows" not in company_obj
        and isinstance(company_obj.get("webviews"), list)
        and isinstance(target_obj.get("windows"), list)
        and "webviews" not in target_obj
    )
    special_keys = {"permissions", "windows", "webviews"} if windows_to_webviews else {"permissions"}
    for key in (set(base_obj) | set(company_obj) | set(target_obj)) - special_keys:
        b_v, c_v, u_v = base_obj.get(key), company_obj.get(key), target_obj.get(key)
        if c_v != b_v and u_v != b_v and c_v != u_v:
            return None
    merged = {}
    key_order = list(target_obj.keys()) + [k for k in company_obj.keys() if k not in target_obj]
    for key in key_order:
        if windows_to_webviews and key == "windows":
            merged_wv = _merge_string_list_3way(base_obj["windows"], company_obj["webviews"], target_obj["windows"])
            if merged_wv is None:
                return None
            merged["webviews"] = merged_wv
        elif windows_to_webviews and key == "webviews":
            continue
        elif key == "permissions":
            merged_perms = _merge_string_list_3way(base_obj["permissions"], company_obj["permissions"], target_obj["permissions"])
            if merged_perms is None:
                return None
            merged["permissions"] = merged_perms
        elif key in company_obj and company_obj[key] != base_obj.get(key) and target_obj.get(key) == base_obj.get(key):
            merged[key] = company_obj[key]
        elif key in target_obj:
            merged[key] = target_obj[key]
    return (json.dumps(merged, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def compute_shared_surface_impacts(base, upstream, conflict_paths):
    upstream_touched = sorted(p for p in (set(base) | set(upstream)) if base.get(p) != upstream.get(p))
    impacts = []
    for prefix, owner, contract, verify in SHARED_CONTRACTS:
        matched = [p for p in upstream_touched if p == prefix or p.startswith(prefix)]
        if matched:
            conflicted = [p for p in matched if p in conflict_paths]
            impacts.append({
                "surface": prefix,
                "owner": owner,
                "contract": contract,
                "verify": verify,
                "paths": matched,
                "conflictedPaths": conflicted,
            })
    return impacts


class Importer:
    def __init__(self, root, error):
        self.root = root.resolve()
        self.error = error
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                        GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")

    def git(self, repo, *args, check=True, input=None):
        result = subprocess.run(
            ["git", "-C", str(repo), "-c", "core.hooksPath=" + os.devnull,
             "-c", "core.attributesFile=" + os.devnull, "-c", "core.autocrlf=false",
             "-c", "rerere.enabled=false", "-c", "merge.renames=true", *args],
            env=self.env, input=input, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        if check and result.returncode:
            raise self.error(result.stderr.decode(errors="replace").strip() or "Git source import failed")
        return result

    def text(self, repo, *args):
        return self.git(repo, *args).stdout.decode().strip()

    def git_path(self, repo, name):
        p = Path(self.text(repo, "rev-parse", "--git-path", name))
        return p if p.is_absolute() else repo / p

    def clean(self, repo):
        dirty = self.git(repo, "status", "--porcelain=v1", "-z", "--untracked-files=all").stdout
        if dirty:
            raise self.error("Checkout is not clean; commit or save tracked and untracked work first.")
        for op in OPERATIONS:
            if self.git_path(repo, op).exists():
                raise self.error("An unrelated Git operation is active: " + op)

    def ancestor(self, repo, a, b):
        result = self.git(repo, "merge-base", "--is-ancestor", a, b, check=False)
        if result.returncode not in (0, 1):
            raise self.error("Cannot verify source ancestry.")
        return result.returncode == 0

    def commit(self, repo, value):
        if not SHA.fullmatch(value) or self.text(repo, "cat-file", "-t", value) != "commit":
            raise self.error("Use an explicit full commit SHA, with the object fetched locally: " + value)
        return value

    @staticmethod
    def write(path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        handle, tmp = tempfile.mkstemp(prefix=".import-", dir=path.parent)
        try:
            with os.fdopen(handle, "w") as out:
                json.dump(value, out, indent=2, ensure_ascii=True)
                out.write("\n")
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)

    def tree(self, repo, revision):
        entries = {}
        for item in self.git(repo, "ls-tree", "-r", "-z", revision).stdout.split(b"\0"):
            if item:
                meta, path = item.split(b"\t", 1)
                mode, kind, oid = meta.decode().split()
                entries[os.fsdecode(path)] = {"mode": mode, "type": kind, "oid": oid}
        return entries

    def preflight(self, args):
        self.clean(self.root)
        b, c, u = (self.commit(self.root, v) for v in (args.base, args.company, args.target))
        if self.text(self.root, "rev-parse", "HEAD") != c:
            raise self.error("Company SHA must equal this clean checkout's HEAD.")
        if not self.ancestor(self.root, b, u):
            raise self.error("The explicit upstream base must be an ancestor of the target.")
        prior = self.git(self.root, "show", c + ":" + MANIFEST, check=False)
        if prior.returncode == 0:
            saved = json.loads(prior.stdout)
            if saved.get("version") != 1 or saved.get("acceptedUpstream") != b:
                raise self.error("Base does not match the committed accepted-baseline manifest.")
            result = self.commit(self.root, saved["companyResult"])
            if not self.ancestor(self.root, result, c):
                raise self.error("The recorded accepted company result is not in this company's history.")
            if self.text(self.root, "rev-parse", result + "^{tree}") != saved["companyResultTree"]:
                raise self.error("Accepted baseline provenance does not match its recorded result.")
        candidate = Path(args.candidate).expanduser().absolute()
        resolved = candidate.resolve()
        if resolved == self.root or self.root in resolved.parents or resolved in self.root.parents:
            raise self.error("Candidate must be outside the source checkout.")
        if candidate.exists() or candidate.is_symlink():
            raise self.error("Candidate path already exists; use import-status/continue/abort or a new path.")
        return b, c, u, candidate

    def parse_merge(self, raw):
        parts = raw.split(b"\0")
        tree = parts.pop(0).decode()
        if not SHA.fullmatch(tree):
            raise self.error("Git returned an invalid candidate tree.")
        stages = []
        while parts and parts[0]:
            meta, path = parts.pop(0).split(b"\t", 1)
            mode, oid, stage = meta.decode().split()
            stages.append({"path": os.fsdecode(path), "mode": mode, "oid": oid, "stage": int(stage)})
        if parts:
            parts.pop(0)
        messages = []
        while parts and parts[0]:
            count = int(parts.pop(0))
            paths = [os.fsdecode(parts.pop(0)) for _ in range(count)]
            kind, message = parts.pop(0).decode(), parts.pop(0).decode(errors="replace")
            messages.append({"paths": paths, "kind": kind, "message": message})
        return tree, stages, messages

    def calculate(self, repo, b, c, u):
        repo.mkdir(parents=True)
        self.git(repo, "init", "--template=", "--initial-branch=codex/import-candidate",
                 "--object-format=" + self.text(self.root, "rev-parse", "--show-object-format"))
        # Only explicit object closures are copied; source refs, index and worktree are never written.
        self.git(repo, "-c", "protocol.file.allow=always", "fetch", "--no-tags",
                 "--no-write-fetch-head", "--no-recurse-submodules", "--", str(self.root),
                 b + ":refs/coldwave/import/base", c + ":refs/coldwave/import/company",
                 u + ":refs/coldwave/import/target")
        result = self.git(repo, "merge-tree", "--write-tree", "--messages", "-z", "--merge-base=" + b, c, u, check=False)
        if result.returncode not in (0, 1) and b"unknown option `merge-base=" in result.stderr:
            # Git 2.38/2.39 compatibility (e.g. Debian Bookworm Git 2.39): `b` is already verified
            # to be an ancestor of `u`, so a temporary `refs/replace` graft of `c -> b` inside this
            # isolated scratch repo yields the bit-for-bit identical 3-way merge tree, stages & markers,
            # and is deleted immediately before any candidate ref or worktree is materialized.
            self.git(repo, "replace", "-f", "--graft", c, b)
            try:
                result = self.git(repo, "merge-tree", "--write-tree", "--messages", "-z", c, u, check=False)
            finally:
                self.git(repo, "replace", "-d", c, check=False)
        if result.returncode not in (0, 1):
            raise self.error("Explicit-base merge-tree requires supported Git: " + result.stderr.decode(errors="replace"))
        tree, stages, messages = self.parse_merge(result.stdout)
        self.git(repo, "update-ref", "refs/coldwave/import/candidate-tree", tree)
        trees = [self.tree(repo, rev) for rev in (b, c, u, tree)]
        base, company, upstream, candidate = trees
        additions = []
        for path in sorted(company.keys() - base.keys()):
            additions.append({"path": path, "company": company[path], "candidate": candidate.get(path),
                              "preserved": company[path] == candidate.get(path)})
        changed = sorted(set().union(*(set(t) for t in trees)))
        inventory = [{"path": p, "base": base.get(p), "company": company.get(p),
                      "upstream": upstream.get(p), "candidate": candidate.get(p)}
                     for p in changed if not base.get(p) == company.get(p) == upstream.get(p) == candidate.get(p)]
        conflict_paths = {s["path"] for s in stages}
        impacts = compute_shared_surface_impacts(base, upstream, conflict_paths)
        taxonomy = summarize_conflicts(stages)
        state = {"version": 1, "source": str(self.root), "candidate": str(repo.resolve()),
                 "base": b, "company": c, "target": u, "candidateTree": tree,
                 "branch": "codex/import-candidate", "phase": "calculated", "mergeExitCode": result.returncode,
                 "gitVersion": self.text(repo, "--version"), "stages": stages, "messages": messages,
                 "companyAdditions": additions, "inventory": inventory,
                 "sharedSurfaceImpacts": impacts,
                 "conflictTaxonomy": taxonomy,
                 "mergeOutputSha256": hashlib.sha256(result.stdout).hexdigest(),
                 "history": "Ordinary company-parent source import; no upstream parent or synthetic ancestry"}
        folder = self.git_path(repo, STATE).parent
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "merge-tree.raw").write_bytes(result.stdout)
        self.write(folder / "state.json", state)
        return state

    def materialize(self, repo, state):
        self.git(repo, "checkout", "-B", state["branch"], state["company"])
        state["phase"] = "materializing"
        self.write(self.git_path(repo, STATE), state)
        self.git(repo, "read-tree", "--reset", "-u", state["candidateTree"])
        if state["stages"]:
            raw = b""
            for path in sorted({s["path"] for s in state["stages"]}):
                raw += b"0 " + b"0" * len(state["company"]) + b"\t" + os.fsencode(path) + b"\0"
            for stage in state["stages"]:
                raw += (stage["mode"] + " " + stage["oid"] + " " + str(stage["stage"]) + "\t").encode() + os.fsencode(stage["path"]) + b"\0"
            self.git(repo, "update-index", "-z", "--index-info", input=raw)
        state["phase"] = "conflicted" if state["mergeExitCode"] else "ready"
        self.write(self.git_path(repo, STATE), state)

    def start(self, args):
        b, c, u, candidate = self.preflight(args)
        if b == u:
            print(json.dumps({"status": "already-at-baseline", "base": b, "company": c, "target": u}))
            return 0
        if args.dry_run:
            with tempfile.TemporaryDirectory(prefix="coldwave-import-preview-") as tmp:
                state = self.calculate(Path(tmp) / "candidate", b, c, u)
                print(json.dumps({"status": "dry-run", "base": b, "company": c, "target": u,
                                  "candidateTree": state["candidateTree"], "conflicts": state["stages"],
                                  "conflictTaxonomy": state["conflictTaxonomy"],
                                  "messages": state["messages"], "companyAdditions": state["companyAdditions"],
                                  "sharedSurfaceImpacts": state["sharedSurfaceImpacts"]}, indent=2))
            return 0
        state = self.calculate(candidate, b, c, u)
        self.materialize(candidate, state)
        self.report(candidate, state)
        return 1 if state["mergeExitCode"] else 0

    def load(self, args):
        repo = Path(args.candidate).resolve()
        if self.text(repo, "rev-parse", "--show-toplevel") != str(repo):
            raise self.error("Candidate must be its own repository root.")
        state = json.loads(self.git_path(repo, STATE).read_text())
        if state.get("version") != 1 or state.get("candidate") != str(repo):
            raise self.error("Unrecognized or relocated import candidate; inspect its provenance.")
        for key in ("base", "company", "target"):
            if self.text(repo, "rev-parse", "refs/coldwave/import/" + key) != state[key]:
                raise self.error("Import input references changed; no automatic reuse is allowed.")
        if self.text(repo, "symbolic-ref", "--short", "HEAD") != state["branch"]:
            raise self.error("Switch to the recorded candidate branch before managing the import.")
        return repo, state

    @contextmanager
    def lock(self, repo):
        path = self.git_path(repo, STATE).parent / "operation.lock"
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError as error:
            raise self.error("Another importer owns the candidate lock; inspect before retrying.") from error
        try:
            os.close(fd)
            yield
        finally:
            path.unlink()

    def report(self, repo, state):
        conflicts = self.git(repo, "diff", "--name-only", "--diff-filter=U", "-z").stdout
        print(json.dumps({"phase": state["phase"], "candidate": str(repo), "base": state["base"],
                          "company": state["company"], "target": state["target"],
                          "candidateTree": state["candidateTree"], "ledger": str(self.git_path(repo, STATE)),
                          "unresolved": [os.fsdecode(p) for p in conflicts.split(b"\0") if p]}, indent=2))

    def status(self, args):
        repo, state = self.load(args)
        self.report(repo, state)
        return 0

    def resume(self, args):
        repo, state = self.load(args)
        with self.lock(repo):
            if state["phase"] in ("aborted", "accepted"):
                raise self.error("Import is already " + state["phase"] + "; retained files were not changed.")
            if self.git(repo, "ls-files", "--unmerged").stdout:
                raise self.error("Resolve every conflict and git add each resolution first; see the ledger.")
            if self.git(repo, "diff", "--quiet", check=False).returncode:
                raise self.error("Stage your candidate edits before continuing.")
            if state["phase"] in ("calculated", "materializing"):
                raise self.error("Preparation was interrupted; inspect the retained candidate or abort and use a fresh path.")
            if self.text(repo, "rev-parse", "HEAD") != state["company"]:
                raise self.error("Candidate was already committed; use import-accept after verification.")
            state["phase"] = "ready"
            state["resolvedTree"] = self.text(repo, "write-tree")
            self.write(self.git_path(repo, STATE), state)
            self.report(repo, state)
            print("Review staged changes, run branding/checks explicitly, then make an ordinary company commit.")
        return 0

    def _blob_or_none(self, repo, rev_and_path):
        res = self.git(repo, "show", rev_and_path, check=False)
        return res.stdout if res.returncode == 0 else None

    def _branded_base_plan(self, repo, base_sha):
        branding_dir = Path(__file__).resolve().parent / "branding"
        if not branding_dir.is_dir():
            return {}
        try:
            from fork_branding import plan_branding
        except Exception:
            return {}
        with tempfile.TemporaryDirectory(prefix="coldwave-import-base-brand-") as tmp:
            wt = Path(tmp) / "base"
            self.git(repo, "worktree", "add", "--detach", str(wt), base_sha)
            try:
                if not all((wt / req).exists() for req in ("package.json", "src-tauri/tauri.conf.json", "index.html", "README.md")):
                    return {}
                raw_plan = plan_branding(wt)
                return {k: (v.encode("utf-8") if isinstance(v, str) else v) for k, v in raw_plan.items()}
            except Exception:
                return {}
            finally:
                self.git(repo, "worktree", "remove", "--force", str(wt), check=False)

    def autofix(self, args):
        print(json.dumps(self.autofix_plan(args), indent=2))
        return 0

    def autofix_plan(self, args):
        """What import-autofix resolves and what it leaves (written unless args.dry_run)."""
        repo, state = self.load(args)
        lock_ctx = self.lock(repo) if not args.dry_run else contextmanager(lambda: (yield))()
        with lock_ctx:
            if state["phase"] != "conflicted":
                raise self.error("Candidate is in phase '" + state["phase"] + "', not 'conflicted'.")
            unresolved_raw = self.git(repo, "diff", "--name-only", "--diff-filter=U", "-z").stdout
            unresolved = sorted(os.fsdecode(p) for p in unresolved_raw.split(b"\0") if p)
            branded_base = self._branded_base_plan(repo, state["base"])
            resolved = []
            skipped = []
            post_commands = []

            def write_and_stage(rel_path, content_bytes):
                dest = repo / rel_path
                if dest.is_symlink() or not dest.resolve().is_relative_to(repo):
                    raise self.error("Refusing autofix write through symlink: " + rel_path)
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(content_bytes)
                self.git(repo, "add", "--", rel_path)

            for path in unresolved:
                b_bytes = self._blob_or_none(repo, "refs/coldwave/import/base:" + path)
                c_bytes = self._blob_or_none(repo, "refs/coldwave/import/company:" + path)
                u_bytes = self._blob_or_none(repo, "refs/coldwave/import/target:" + path)

                # 1. Generated / lockfile artifacts: take target and schedule deterministic regeneration
                if path in GENERATED_RESET_TO_TARGET and u_bytes is not None:
                    if not args.dry_run:
                        write_and_stage(path, u_bytes)
                    cmd = GENERATED_RESET_TO_TARGET[path]
                    if cmd not in post_commands:
                        post_commands.append(cmd)
                    resolved.append({"path": path, "strategy": "generated-reset-to-target", "postContinue": cmd})
                    continue

                # 1b. A built plugin component: upstream's build now, ours again after the rebuild.
                # Where we removed the plugin, it stays removed.
                component = BUILT_COMPONENT.match(path)
                if component and u_bytes is not None:
                    plugin_kept = self.git(repo, "cat-file", "-e", "refs/coldwave/import/company:" + component.group(1) + "/plugin.toml", check=False).returncode == 0
                    if c_bytes is not None:
                        if not args.dry_run:
                            write_and_stage(path, u_bytes)
                        if REBUILD_COMPONENTS not in post_commands:
                            post_commands.append(REBUILD_COMPONENTS)
                        resolved.append({"path": path, "strategy": "built-component-take-target-rebuild-after", "postContinue": REBUILD_COMPONENTS})
                        continue
                    if not plugin_kept:
                        if not args.dry_run:
                            self.git(repo, "rm", "-f", "--", path)
                        resolved.append({"path": path, "strategy": "built-component-of-a-plugin-we-removed"})
                        continue

                # 2. Pure branding-only conflict: company made 0 semantic edits relative to branded(base)
                if b_bytes is not None and c_bytes is not None and branded_base.get(path) == c_bytes:
                    if u_bytes is not None:
                        if not args.dry_run:
                            write_and_stage(path, u_bytes)
                        resolved.append({"path": path, "strategy": "branding-only-take-target-rebrand-after"})
                        continue
                    else:
                        if not args.dry_run:
                            self.git(repo, "rm", "-f", "--", path)
                        resolved.append({"path": path, "strategy": "branding-only-accept-upstream-delete"})
                        continue

                # 3. Deterministic 3-way locale catalog merge (`src/platform/locales/text/*.json`)
                if (path.startswith("src/platform/locales/text/") and path.endswith(".json")
                        and b_bytes is not None and c_bytes is not None and u_bytes is not None):
                    try:
                        merged = _merge_locale_catalog_3way(b_bytes, branded_base.get(path), c_bytes, u_bytes)
                    except Exception:
                        merged = None
                    if merged is not None:
                        if not args.dry_run:
                            write_and_stage(path, merged)
                        resolved.append({"path": path, "strategy": "json-locale-3way-merge"})
                        continue

                # 4. Deterministic 3-way capability permissions union (`src-tauri/capabilities/*.json`)
                if (path.startswith("src-tauri/capabilities/") and path.endswith(".json")
                        and b_bytes is not None and c_bytes is not None and u_bytes is not None):
                    try:
                        merged = _merge_capability_3way(b_bytes, c_bytes, u_bytes)
                    except Exception:
                        merged = None
                    if merged is not None:
                        if not args.dry_run:
                            write_and_stage(path, merged)
                        resolved.append({"path": path, "strategy": "json-capability-permissions-union"})
                        continue

                # 5. Three-way merge of the manifests: upstream's additions, our version and identity
                if path in MANIFEST_JSON and b_bytes is not None and c_bytes is not None and u_bytes is not None:
                    try:
                        merged = _merge_manifest_json_3way(path, b_bytes, c_bytes, u_bytes)
                    except Exception:
                        merged = None
                    if merged is not None:
                        if not args.dry_run:
                            write_and_stage(path, merged)
                        resolved.append({"path": path, "strategy": "json-manifest-3way-merge"})
                        continue

                # 6. The plugin interface version, when it is all upstream changed in that file
                if path == EXTENSION_MANIFEST and b_bytes is not None and c_bytes is not None and u_bytes is not None:
                    try:
                        merged = _merge_extension_manifest_3way(b_bytes, c_bytes, u_bytes)
                    except Exception:
                        merged = None
                    if merged is not None:
                        if not args.dry_run:
                            write_and_stage(path, merged)
                        resolved.append({"path": path, "strategy": "extension-engine-version-bump"})
                        continue

                stages_by_path = {path: [s for s in state["stages"] if s["path"] == path]}
                cat, hint = classify_conflict_path(path, stages_by_path)
                skipped.append({"path": path, "category": cat, "guidance": hint})

            # A catalog upstream adds arrives whole: take out what we removed from the ones we had.
            catalogs = [os.fsdecode(p) for p in self.git(
                repo, "ls-tree", "-r", "--name-only", "-z", "refs/coldwave/import/target", "--", LOCALE_TEXT,
            ).stdout.split(b"\0") if p.endswith(b".json")]
            sides = {path: tuple(self._blob_or_none(repo, "refs/coldwave/import/" + ref + ":" + path)
                                 for ref in ("base", "company")) for path in catalogs}
            added = [path for path in catalogs if sides[path] == (None, None)]
            if added:
                try:
                    removed = _catalog_keys_we_removed([
                        tuple(json.loads(blob.decode("utf-8")) for blob in (base, branded_base.get(path, base), company))
                        for path, (base, company) in sides.items() if base is not None and company is not None
                    ])
                except Exception:
                    removed = set()
                for path in added:
                    pruned = _prune_new_locale_catalog(self._blob_or_none(repo, "refs/coldwave/import/target:" + path), removed)
                    if pruned is None:
                        continue
                    if not args.dry_run:
                        write_and_stage(path, pruned)
                    resolved.append({"path": path, "strategy": "json-locale-new-catalog-without-what-we-removed"})

            # JSON written by a merge is not laid out the way the formatter wants it.
            rewritten = sorted(r["path"] for r in resolved if r["strategy"].startswith("json-"))
            if rewritten:
                post_commands.append("pnpm exec oxfmt " + " ".join(rewritten))
            # A moved plugin interface leaves the bundled components built against the old one.
            if self.git(repo, "diff", "--name-only", "refs/coldwave/import/base", "refs/coldwave/import/target",
                        "--", *PLUGIN_INTERFACE).stdout.strip():
                listed = self.git(repo, "ls-tree", "-r", "--name-only", "-z", "refs/coldwave/import/company",
                                  "--", BUNDLED_PLUGINS).stdout.split(b"\0")
                packages = sorted(os.fsdecode(p).split("/")[2] for p in listed
                                  if p.count(b"/") == 3 and p.endswith(b"/Cargo.toml"))
                if packages:
                    post_commands.append("plugins/build.sh " + " ".join("company/" + name for name in packages))

            # Workflows are ours (this repository has no hosted CI of upstream's), upstream's
            # community files are absent here, and the agents' guide and skills are this
            # repository's own, so every path under KEPT_OURS stays as the company side has it:
            # what upstream adds is left out and what it removes stays.
            for kept in KEPT_OURS:
                ours = "refs/coldwave/import/company"
                changed = self.git(repo, "diff", "--cached", "--name-only", "-z", ours, "--", kept).stdout
                for path in sorted(os.fsdecode(p) for p in changed.split(b"\0") if p):
                    skipped = [item for item in skipped if item.get("path") != path]
                    resolved = [item for item in resolved if item["path"] != path]
                    c_bytes = self._blob_or_none(repo, ours + ":" + path)
                    if not args.dry_run:
                        if c_bytes is None:
                            self.git(repo, "rm", "-q", "-f", "--cached", "--", path)
                            (repo / path).unlink(missing_ok=True)
                        else:
                            # From the commit, not from its bytes: a link stays a link, and a path
                            # upstream's ignore file now names is still staged.
                            self.git(repo, "checkout", "-q", ours, "--", path)
                    resolved.append({"path": path, "strategy": "kept-ours"})

            if not args.dry_run and (resolved or post_commands):
                state.setdefault("autofixLog", []).extend(resolved)
                state["postContinueCommands"] = post_commands
                self.write(self.git_path(repo, STATE), state)

            return {
                "dryRun": bool(args.dry_run),
                "candidate": str(repo),
                "resolvedCount": len(resolved),
                "remainingCount": len(skipped),
                "resolved": resolved,
                "postContinueCommands": post_commands,
                "remaining": skipped,
            }

    def abort(self, args):
        repo, state = self.load(args)
        with self.lock(repo):
            if state["phase"] == "accepted":
                raise self.error("Accepted import cannot be aborted; review its company commits normally.")
            state["phase"] = "aborted"
            self.write(self.git_path(repo, STATE), state)
            print("Import abandoned. Candidate files, resolutions, objects and ledger are retained; source is unchanged.")
        return 0

    def accept(self, args):
        repo, state = self.load(args)
        with self.lock(repo):
            if state["phase"] in ("aborted", "accepted", "calculated", "materializing"):
                raise self.error("Candidate is not awaiting acceptance.")
            self.clean(repo)
            result = self.text(repo, "rev-parse", "HEAD")
            if result == state["company"] or not self.ancestor(repo, state["company"], result):
                raise self.error("Commit the reviewed candidate on its recorded company parent first.")
            for line in self.text(repo, "rev-list", "--parents", state["company"] + ".." + result).splitlines():
                if len(line.split()) != 2:
                    raise self.error("Source imports must use ordinary single-parent company commits, not history merges.")
            raw = Path(args.verification).read_bytes()
            if len(raw) > 65536:
                raise self.error("Verification receipt exceeds 64 KiB.")
            verification = json.loads(raw)
            if (not isinstance(verification, dict) or verification.get("status") != "passed"
                    or verification.get("commit") != result or not isinstance(verification.get("checks"), list)
                    or not verification["checks"] or not all(isinstance(check, str) and check.strip() for check in verification["checks"])):
                raise self.error("Verification receipt requires this exact result commit, status=passed and nonempty check names.")
            tree = self.tree(repo, result)
            changed = [a["path"] for a in state["companyAdditions"] if tree.get(a["path"]) != a["company"]]
            reviewed = json.loads(Path(args.review_preservation).read_text()) if args.review_preservation else []
            if not isinstance(reviewed, list) or sorted(reviewed) != sorted(changed):
                raise self.error("Changed company additions require an exact reviewed path-list via --review-preservation: " + json.dumps(changed))
            manifest = {"version": 1, "previousUpstream": state["base"], "acceptedUpstream": state["target"],
                        "acceptedUpstreamDate": self.text(repo, "show", "-s", "--format=%cs", state["target"]),
                        "companyParent": state["company"], "companyResult": result,
                        "companyResultTree": self.text(repo, "rev-parse", result + "^{tree}"),
                        "verification": verification, "verificationSha256": hashlib.sha256(raw).hexdigest(),
                        "reviewedCompanyAdditions": reviewed, "mergeOutputSha256": state["mergeOutputSha256"]}
            path, listed = repo / MANIFEST, repo / fork_ours.UPSTREAM_PATHS
            for dest in (path, listed):
                if dest.is_symlink() or dest.parent.is_symlink() or not dest.resolve().is_relative_to(repo):
                    raise self.error("Accepted-baseline manifest cannot be written through a symlink.")
            self.write(path, manifest)
            # Upstream's paths at this baseline: what tells our files from upstream's until the next import.
            names = fork_ours.listing(self.git(repo, "ls-tree", "-r", "--name-only", "-z", state["target"]).stdout)
            listed.write_text(names, encoding="utf-8", errors="surrogateescape")
            # The readme and FORK.md say which upstream commit this is: written here, not by hand.
            from fork_branding import plan_upstream_statement
            stated = plan_upstream_statement(repo)
            for relative, text in stated.items():
                dest = repo / relative
                if dest.is_symlink() or not dest.resolve().is_relative_to(repo):
                    raise self.error("The upstream statement cannot be written through a symlink: " + relative)
                dest.write_bytes(text.encode("utf-8"))
            self.git(repo, "add", "--", MANIFEST, fork_ours.UPSTREAM_PATHS, *sorted(stated))
            state["phase"] = "accepted"
            state["companyResult"] = result
            self.write(self.git_path(repo, STATE), state)
            print("Verified baseline manifest staged. Review and commit it; the next import uses target as base.")
            print("Source branches were not moved. Integrate the company commits after review; never force-push.")
        return 0


def register(commands, root, error):
    importer = Importer(root, error)
    start = commands.add_parser("source-import", help="prepare an isolated explicit-base source import")
    for name in ("base", "company", "target", "candidate"):
        start.add_argument("--" + name, required=True)
    start.add_argument("--dry-run", action="store_true", help="calculate in temporary storage; no source or candidate changes")
    start.set_defaults(run=importer.start)
    for name, handler in (("status", importer.status), ("autofix", importer.autofix), ("continue", importer.resume), ("abort", importer.abort), ("accept", importer.accept)):
        parser = commands.add_parser("import-" + name, help=name + " an isolated source import")
        parser.add_argument("--candidate", required=True)
        if name == "autofix":
            parser.add_argument("--dry-run", action="store_true", help="preview deterministic conflict resolutions without writing")
        if name == "accept":
            parser.add_argument("--verification", required=True, help="JSON receipt with exact result commit, status=passed and checks")
            parser.add_argument("--review-preservation", help="JSON array acknowledging exact changed company-added paths")
        parser.set_defaults(run=handler)
