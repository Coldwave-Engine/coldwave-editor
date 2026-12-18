#!/usr/bin/env python3
"""Package the already-built connector with its stable WebKit application identity."""
import argparse
import pathlib
import plistlib
import shutil
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("--binary", type=pathlib.Path, required=True)
parser.add_argument("--output", type=pathlib.Path, required=True)
args = parser.parse_args()
source = args.binary.resolve(strict=True)
bundle = args.output.absolute()
if not source.is_file() or bundle.suffix != ".app":
    parser.error("binary must be a file and output must end in .app")
if bundle.is_symlink():
    parser.error("output cannot be a symlink")
contents = bundle / "Contents"
executable = contents / "MacOS" / "coldwave-crew-connector"
executable.parent.mkdir(parents=True, exist_ok=True)
exe_tmp = contents / "MacOS" / ".coldwave-crew-connector.tmp"
exe_tmp.unlink(missing_ok=True)
shutil.copy2(source, exe_tmp)
exe_tmp.chmod(0o755)
exe_tmp.replace(executable)
with (contents / "Info.plist").open("wb") as handle:
    plistlib.dump({"CFBundleIdentifier": "com.joydle.coldwave.crew-connector",
        "CFBundleName": "Coldwave Crew Connector", "CFBundleExecutable": executable.name,
        "CFBundlePackageType": "APPL", "CFBundleVersion": "1", "CFBundleShortVersionString": "1.0",
        "LSMinimumSystemVersion": "14.0", "LSUIElement": True, "NSHighResolutionCapable": True}, handle)
subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(bundle)], check=True)
print(executable)
