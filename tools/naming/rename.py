"""Prepare or apply a reviewed production rename plan against this checkout's resolved Java declarations."""
import argparse
import csv
import hashlib
from pathlib import Path
import re
import sys

import audit


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--template", type=Path)
    action.add_argument("--apply", type=Path)
    args = parser.parse_args()
    out = audit.OUT
    out.mkdir(parents=True, exist_ok=True)
    files = audit.tracked()
    audit.audit_java(files)
    symbols = {(s["path"], s["ordinal"]): s for s in audit.rows(out / "symbols.tsv")}
    sites = {}
    for site in audit.rows(out / "rename-sites.tsv"):
        sites.setdefault((site["declarationPath"], site["ordinal"]), []).append(site)
    if args.template:
        columns = ["path", "ordinal", "line", "owner", "type", "old", "new", "sourceSha256"]
        hashes = {}
        with args.template.open("x", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
            writer.writerow(columns)
            for key in sites:
                path, ordinal = key
                s = symbols[key]
                if path not in hashes:
                    hashes[path] = digest((audit.ROOT / path).read_bytes())
                writer.writerow([path, ordinal, s["line"], s["owner"], s["type"], s["name"], "", hashes[path]])
        return

    before = {n: (out / n).read_bytes() for n in ("bindings.sha256", "contracts.sha256")}
    originals, edits = {}, {}
    for row in audit.rows(args.apply):
        new = row["new"].strip()
        if not new or new == row["old"]:
            continue
        key = row["path"], row["ordinal"]
        s = symbols.get(key)
        if key not in sites or not s or (s["name"], s["type"], s["owner"]) != (row["old"], row["type"], row["owner"]):
            sys.exit(f"Declaration changed; regenerate the plan: {key}")
        if not re.fullmatch("[a-z][A-Za-z0-9]*", new):
            sys.exit(f"Expected a lower camel case variable name: {new}")
        declaration = audit.ROOT / row["path"]
        if digest(declaration.read_bytes()) != row["sourceSha256"]:
            sys.exit(f"Stale plan: {row['path']}")
        if len(sites[key]) != int(s["uses"]) + 1:
            sys.exit(f"Incomplete source positions: {key}")
        for site in sites[key]:
            path = audit.ROOT / site["path"]
            if path not in originals:
                originals[path] = path.read_bytes()
            offset = int(site["startUtf16"]) * 2, int(site["endUtf16"]) * 2
            changes = edits.setdefault(path, {})
            if offset in changes:
                sys.exit(f"Overlapping plans at {path} {offset}")
            changes[offset] = s["name"], new

    replacements = {}
    for path, changes in edits.items():
        source = originals[path].decode("utf-8").encode("utf-16-le")
        parts, previous = [], 0
        for (start, end), (old, new) in sorted(changes.items()):
            if start < previous or source[start:end].decode("utf-16-le") != old:
                sys.exit(f"Token mismatch at {path}:{start // 2}")
            parts.extend([source[previous:start], new.encode("utf-16-le")])
            previous = end
        replacements[path] = (b"".join(parts) + source[previous:]).decode("utf-16-le").encode("utf-8")

    written = []
    try:
        for path, updated in replacements.items():
            if path.read_bytes() != originals[path]:
                sys.exit(f"Concurrent edit before write: {path}")
            written.append(path)
            path.write_bytes(updated)
        audit.audit_java(files)
        if any((out / n).read_bytes() != fingerprint for n, fingerprint in before.items()):
            sys.exit("Rename changed resolved bindings or protected contracts")
    except BaseException:
        for path in reversed(written):
            if path.read_bytes() == replacements[path]:
                path.write_bytes(originals[path])
            else:
                print(f"Inspect concurrent or partial write at {path}", file=sys.stderr)
        raise
    print(f"Verified renames in {len(written)} files")


if __name__ == "__main__":
    main()
