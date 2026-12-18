#!/usr/bin/env python3
"""Build and package Coldwave Terminal CLI + Crew Connector for macOS pilot distribution."""
import argparse
import hashlib
import os
import pathlib
import shutil
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parents[3]
PACKAGE_CONNECTOR = REPO / "crates" / "ide-crew-connector" / "scripts" / "package.py"
SMOKE_CONNECTOR = REPO / "crates" / "ide-crew-connector" / "scripts" / "smoke.py"

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--output",
    type=pathlib.Path,
    default=REPO / "dist" / "pilot-cli-macos",
    help="Output directory for the packaged pilot bundle (default: dist/pilot-cli-macos)",
)
parser.add_argument(
    "--debug",
    action="store_true",
    help="Package debug binaries instead of optimized --release binaries",
)
parser.add_argument(
    "--install-link",
    action="store_true",
    help="Also symlink ~/.local/bin/coldwave-agent to the packaged CLI (never overwrites foreign commands)",
)
parser.add_argument(
    "--no-archive",
    action="store_true",
    help="Skip creating the distributable .zip archive alongside the output directory",
)
args = parser.parse_args()

profile = "debug" if args.debug else "release"
build_cmd = ["cargo", "build", "-p", "ide-tui", "-p", "ide-crew-connector"]
if not args.debug:
    build_cmd.append("--release")

subprocess.run(build_cmd, cwd=REPO, check=True)

target_dir = pathlib.Path(os.environ.get("CARGO_TARGET_DIR", REPO / "target")) / profile
cli_src = target_dir / "coldwave"
connector_src = target_dir / "coldwave-crew-connector"

out_dir = args.output.resolve()
if out_dir.is_symlink():
    sys.exit("error: output directory cannot be a symlink")
out_dir.mkdir(parents=True, exist_ok=True)

cli_dst = out_dir / "coldwave"
cli_tmp = out_dir / ".coldwave.tmp"
if cli_tmp.exists() or cli_tmp.is_symlink():
    cli_tmp.unlink()
shutil.copy2(cli_src, cli_tmp)
cli_tmp.chmod(0o755)
if sys.platform == "darwin":
    subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(cli_tmp)], check=True)
cli_tmp.replace(cli_dst)
shutil.copy2(REPO / "crates" / "ide-tui" / "README.md", out_dir / "README.md")

connector_app = out_dir / "Coldwave Crew Connector.app"
subprocess.run(
    [sys.executable, str(PACKAGE_CONNECTOR), "--binary", str(connector_src), "--output", str(connector_app)],
    cwd=REPO,
    check=True,
)
connector_exe = connector_app / "Contents" / "MacOS" / "coldwave-crew-connector"
subprocess.run([sys.executable, str(SMOKE_CONNECTOR), "--executable", str(connector_exe)], cwd=REPO, check=True)
subprocess.run([str(cli_dst), "--version"], check=True)
subprocess.run([str(cli_dst), "agent", "--help"], stdout=subprocess.DEVNULL, check=True)


def sha256_file(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


checksums_path = out_dir / "SHA256SUMS"
checksum_lines = [
    f"{sha256_file(cli_dst)}  coldwave",
    f"{sha256_file(connector_exe)}  Coldwave Crew Connector.app/Contents/MacOS/coldwave-crew-connector",
    f"{sha256_file(out_dir / 'README.md')}  README.md",
]
checksums_path.write_text("\n".join(checksum_lines) + "\n", encoding="utf-8")

if not args.no_archive:
    archive_path = out_dir.with_suffix(".zip")
    archive_tmp = out_dir.parent / f".{archive_path.name}.tmp"
    if archive_tmp.exists():
        archive_tmp.unlink()
    if sys.platform == "darwin":
        subprocess.run(
            ["/usr/bin/ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", str(out_dir), str(archive_tmp)],
            check=True,
        )
    else:
        base_no_ext = str(out_dir.parent / f".{out_dir.name}.tmp")
        made = pathlib.Path(shutil.make_archive(base_no_ext, "zip", root_dir=out_dir.parent, base_dir=out_dir.name))
        made.replace(archive_tmp)
    archive_tmp.replace(archive_path)
    archive_sha = sha256_file(archive_path)
    archive_sha_path = out_dir.parent / f"{archive_path.name}.sha256"
    archive_sha_path.write_text(f"{archive_sha}  {archive_path.name}\n", encoding="utf-8")
    print(f"Pilot archive ready: {archive_path} (sha256: {archive_sha[:16]}...)")

if args.install_link:
    share_dir = pathlib.Path.home() / ".local" / "share" / "coldwave"
    durable_cli_dir = share_dir / "cli"
    durable_cli_dir.mkdir(parents=True, exist_ok=True)
    durable_cli = durable_cli_dir / "coldwave"
    durable_cli_tmp = durable_cli_dir / ".coldwave.tmp"
    if durable_cli_tmp.exists() or durable_cli_tmp.is_symlink():
        durable_cli_tmp.unlink()
    shutil.copy2(cli_dst, durable_cli_tmp)
    durable_cli_tmp.chmod(0o755)
    if sys.platform == "darwin":
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(durable_cli_tmp)], check=True)
    durable_cli_tmp.replace(durable_cli)

    durable_connector = share_dir / "Coldwave Crew Connector.app"
    if durable_connector.exists():
        shutil.rmtree(durable_connector)
    shutil.copytree(connector_app, durable_connector, symlinks=True)
    if sys.platform == "darwin":
        subprocess.run(["/usr/bin/codesign", "--force", "--deep", "--sign", "-", str(durable_connector)], check=True)
    print(f"Installed durable CLI + Crew connector in {share_dir}")

    bin_dir = pathlib.Path.home() / ".local" / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    link = bin_dir / "coldwave-agent"
    if link.exists() or link.is_symlink():
        if not link.is_symlink():
            sys.exit(f"error: refusing to overwrite existing non-symlink {link}")
        link.unlink()
    link.symlink_to(durable_cli)
    print(f"Linked {link} -> {durable_cli}")
    launcher = bin_dir / "coldwave"
    if not launcher.exists() and not launcher.is_symlink():
        launcher.symlink_to(durable_cli)
        print(f"Linked {launcher} -> {durable_cli}")
    elif launcher.is_symlink():
        target_str = str(os.readlink(launcher))
        if target_str.endswith("/coldwave") and "Contents/Resources/bin/openidea" not in target_str:
            launcher.unlink()
            launcher.symlink_to(durable_cli)
            print(f"Repointed {launcher} -> {durable_cli}")
    elif launcher.is_file() and not launcher.is_symlink():
        text = launcher.read_text(encoding="utf-8", errors="ignore")
        if "# OpenIDEA command launcher v1" in text and "coldwave-agent" not in text:
            lines = text.splitlines()
            if len(lines) >= 3:
                upgraded = "\n".join(
                    lines[:2]
                    + [
                        'if [ "${1-}" = "agent" ] && [ -x "$(dirname "$0")/coldwave-agent" ]; then',
                        '    exec "$(dirname "$0")/coldwave-agent" "$@"',
                        "fi",
                    ]
                    + lines[2:]
                ) + "\n"
                launcher.write_text(upgraded, encoding="utf-8")
                launcher.chmod(0o755)
                print(f"Upgraded {launcher} wrapper to forward `coldwave agent` -> `coldwave-agent`")

print(f"Pilot bundle ready: {out_dir}")
