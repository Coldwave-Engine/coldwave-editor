#!/usr/bin/env bash
# Builds the bundled packages whose components are checked in (Brief, Crew and Ledger), with the
# building machine's paths taken out of them: the compiler writes Cargo's and rustup's folders,
# the checkout and the home folder as /cargo, /rustup, /source and ~ wherever it embeds a path
# (panic messages, the names of the files compiled), so a component names no one's machine.
#
#   plugins/company/build.sh      then commit each package's dist/
#
# Brief's receipt (dist/provenance.json) is written by its build-package.mjs, Ledger's
# fingerprint by plugins/build.sh, Crew's hashes of its component and lock
# (dist/build-manifest.json) here.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"

# The last prefix that matches is the one used: the most particular last.
remap=("$HOME=~" "${RUSTUP_HOME:-$HOME/.rustup}=/rustup" "${CARGO_HOME:-$HOME/.cargo}=/cargo" "$repo=/source")
if [ -n "${CARGO_TARGET_DIR:-}" ]; then remap+=("$CARGO_TARGET_DIR=/target"); fi
flags=()
for prefix in "${remap[@]}"; do flags+=("--remap-path-prefix=$prefix"); done
CARGO_ENCODED_RUSTFLAGS="$(IFS=$'\x1f'; echo "${flags[*]}")"
export CARGO_ENCODED_RUSTFLAGS

rustup target list --installed | grep -qx wasm32-wasip2 || rustup target add wasm32-wasip2
node "$here/coldwave-brief/build-package.mjs"
"$repo/plugins/build.sh" company/coldwave-ledger company/coldwave-crew
rm -f "$here/coldwave-crew/dist/plugin.wasm.sources"
python3 - "$here/coldwave-crew/dist" <<'EOF'
import hashlib, json, sys
from pathlib import Path
dist = Path(sys.argv[1])
wasm = (dist / "plugin.wasm").read_bytes()
manifest = json.loads((dist / "build-manifest.json").read_text())
manifest["wasm"] = {"sha256": hashlib.sha256(wasm).hexdigest(), "bytes": len(wasm)}
manifest["locks"]["plugin/Cargo.lock"] = hashlib.sha256((dist.parent / "Cargo.lock").read_bytes()).hexdigest()
(dist / "build-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
EOF

# What the components hold of a machine: nothing.
found=0
for package in coldwave-brief coldwave-crew coldwave-ledger; do
  if strings "$here/$package/dist/plugin.wasm" | grep -E "$HOME|/Users/|/home/|/private/(tmp|var)/" ; then
    echo "FAIL $package: dist/plugin.wasm still names a path of this machine"
    found=1
  fi
done
exit "$found"
