#!/usr/bin/env python3
"""Inventory immutable Git trees without reading data, keys or operational services.

Path categories guide review. They do not establish functional parity or runtime
availability. Documentation, agent memory and non-code assets are counted only;
their individual paths and contents are not exported.
"""
import argparse
import collections
import csv
import io
import json
from pathlib import Path
import re
import subprocess


def commit(value):
    if not re.fullmatch(r"[a-f0-9]{40}", value):
        raise argparse.ArgumentTypeError("Use an immutable full commit SHA")
    return value


def git(repo, *args):
    return subprocess.check_output(["git", *args], cwd=repo)


def tree(repo, ref):
    if git(repo, "cat-file", "-t", ref).strip() != b"commit":
        raise ValueError("The revision must identify a commit")
    result = {}
    for entry in git(repo, "ls-tree", "-rz", ref).split(b"\0"):
        if not entry:
            continue
        metadata, path = entry.split(b"\t", 1)
        mode, kind, sha = metadata.decode().split()
        if kind != "blob":
            raise ValueError("Review non-file Git entries explicitly")
        result[path.decode()] = (mode, sha)
    return result


CODE_SUFFIXES = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py",
                 ".ps1", ".sh", ".sql", ".json", ".yml", ".yaml", ".css", ".html", ".toml"}
COUNT_ONLY = {"documentation_and_memory", "non_code_assets_and_other"}


def category(path):
    lower = path.lower()
    suffix = Path(path).suffix.lower()
    if path.startswith((".agents/", "docs/")) or suffix in {".md", ".rst", ".txt"}:
        return "documentation_and_memory"
    if path.startswith("migrations/") and suffix == ".sql":
        return "database_migrations"
    if suffix in CODE_SUFFIXES and any(value in lower for value in
                                      (".test.", ".spec.", "/tests/", "/__tests__/")):
        return "automated_tests"
    if suffix in CODE_SUFFIXES and path.startswith(("server/xenia-", "shared/xenia",
                                                     "client/src/components/xenia-", "client/src/lib/xenia-")):
        return "xenia_adapters_and_controlplane"
    if suffix in CODE_SUFFIXES and path.startswith("services/programming-assistant/"):
        return "assistant_source_for_review"
    if suffix in CODE_SUFFIXES and path.startswith(("client/src/", "server/", "shared/")):
        return "pms_source_for_review"
    if path.startswith(("Dockerfile", ".github/workflows/")) or (
        "/" not in path and (suffix in {".json", ".toml"} or path.endswith(".dockerignore"))
    ):
        return "build_and_delivery"
    if suffix in CODE_SUFFIXES and path.startswith(("script/", "scripts/", "config/")):
        return "operational_tools"
    return "non_code_assets_and_other"


def inventory(repo, maran_ref, xenia_ref):
    maran, xenia = tree(repo, maran_ref), tree(repo, xenia_ref)
    all_paths = maran.keys() | xenia.keys()
    changes = []
    for path in sorted(all_paths):
        if maran.get(path) == xenia.get(path):
            continue
        status = "only_maran" if path not in xenia else "only_xenia" if path not in maran else "different"
        changes.append({"category": category(path), "status": status, "path": path})
    # Check completeness against Git's separate diff implementation, without
    # treating renames or a file count as a count of missing features.
    expected = {p.decode() for p in git(repo, "diff", "--name-only", "--no-renames", "-z",
                                        maran_ref, xenia_ref).split(b"\0") if p}
    if expected != {row["path"] for row in changes}:
        raise ValueError("Tree inventory differs from Git's changed-path list")
    counts = collections.Counter(row["status"] for row in changes)
    by_category = {}
    for row in changes:
        totals = by_category.setdefault(row["category"], collections.Counter())
        totals[row["status"]] += 1
        totals["total"] += 1
    exported = [row for row in changes if row["category"] not in COUNT_ONLY]
    summary = {
        "formatVersion": 1,
        "references": {"maran": maran_ref, "xeniaPrepared": xenia_ref},
        "counts": {"maranTrackedFiles": len(maran), "xeniaPreparedTrackedFiles": len(xenia),
                   "identicalPathsAndBlobs": len(all_paths) - len(changes),
                   "changedPaths": len(changes), **dict(sorted(counts.items())),
                   "exportedTechnicalPaths": len(exported), "countOnlyPaths": len(changes) - len(exported)},
        "categories": {key: dict(sorted(value.items())) for key, value in sorted(by_category.items())},
        "limitations": [
            "Changed paths are not missing features; additions, tests, adapters and documentation are included.",
            "A shared file does not establish runtime availability, functional equivalence, deployment or production readiness.",
            "Path categories are review aids, not product exceptions. Hotel commercial operations remain part of the shared PMS.",
            "Individual documentation, memory and non-code asset paths are omitted from the exported inventory.",
        ],
    }
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=["category", "status", "path"], lineterminator="\n")
    writer.writeheader()
    writer.writerows(exported)
    return summary, stream.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path("."))
    parser.add_argument("--maran", type=commit, required=True)
    parser.add_argument("--xenia", type=commit, required=True)
    parser.add_argument("--summary", type=Path, required=True)
    parser.add_argument("--inventory", type=Path, required=True)
    args = parser.parse_args()
    summary, rows = inventory(args.repo, args.maran, args.xenia)
    for path in (args.summary, args.inventory):
        path.parent.mkdir(parents=True, exist_ok=True)
    args.summary.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    args.inventory.write_text(rows, encoding="utf8")
    print(json.dumps(summary["counts"], sort_keys=True))


if __name__ == "__main__":
    main()
