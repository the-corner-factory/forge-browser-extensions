"""Build a Chrome Web Store ZIP from an extension directory."""

import argparse
import json
import re
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("extension", help="Top-level extension directory, e.g. time-tracking")
source = parser.add_mutually_exclusive_group()
source.add_argument("--working-tree", action="store_true", help="Package current tracked files")
source.add_argument("ref", nargs="?", help="Git tag or commit (default: HEAD)")
args = parser.parse_args()
if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*", args.extension):
    parser.error("Use the name of a top-level extension directory.")

if args.working_tree:
    files = git("ls-files", "-z", "--", args.extension).decode().split("\0")
    files = [name for name in files if name and (ROOT / name).is_file()]
else:
    ref = args.ref or "HEAD"
    commit = git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}").decode().strip()
    files = git("ls-tree", "-r", "--name-only", "-z", commit, "--", args.extension).decode().split("\0")
    files = list(filter(None, files))


def read(name):
    if args.working_tree:
        return (ROOT / name).read_bytes()
    return git("show", f"{commit}:{name}")


if f"{args.extension}/manifest.json" not in files:
    parser.error(f"No manifest.json found in {args.extension}.")

dist = ROOT / "dist"
dist.mkdir(exist_ok=True)
destination = dist / f"{args.extension}.zip"
with tempfile.TemporaryDirectory(dir=dist) as staging:
    candidate = Path(staging) / destination.name
    with ZipFile(candidate, "w") as archive:
        for path in files:
            name = path[len(args.extension) + 1:]
            if name == "CONTRIBUTING.md":
                continue
            data = read(path)
            if name == "manifest.json":
                manifest = json.loads(data)
                manifest.pop("key", None)  # Chrome assigns the store item's ID.
                data = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode()
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
        if f"{args.extension}/LICENSE" not in files:
            archive.writestr(ZipInfo("LICENSE"), read("LICENSE"), compress_type=ZIP_DEFLATED)
    candidate.replace(destination)
print(destination)
