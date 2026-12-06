#!/usr/bin/env python3
"""folder_map.py — index every file and folder in this repo for agent navigation.

Walks the repo, skips cruft, and writes two indexes at the repo root:

  FOLDER_MAP.md    human/agent-readable index (overview, dir index, artifacts)
  FOLDER_MAP.json  machine-readable version of the same data

For HTML artifacts it extracts the <title> (or first <h1>) so a model's
self-contained single-file output — which CodeGraph cannot see — is at
least identifiable by name and size.

Usage:  python3 tools/folder_map.py
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_MD = ROOT / "FOLDER_MAP.md"
OUT_JSON = ROOT / "FOLDER_MAP.json"

SKIP_DIRS = {".git", ".codegraph", ".playwright-cli", "node_modules", "__pycache__"}
SKIP_FILES = {".DS_Store"}
TEXT_EXTS = {
    ".html", ".htm", ".js", ".mjs", ".cjs", ".ts", ".json", ".txt",
    ".md", ".css", ".yml", ".yaml", ".xml", ".svg", ".py", ".sh",
}

TITLE_RE = re.compile(rb"<title[^>]*>(.*?)</title>", re.I | re.S)
H1_RE = re.compile(rb"<h1[^>]*>(.*?)</h1>", re.I | re.S)
TAG_RE = re.compile(rb"<[^>]+>")


def human(n: int) -> str:
    if n < 1024:
        return f"{n} B"
    val = float(n)
    for unit in ("KB", "MB", "GB"):
        val /= 1024
        if val < 1024:
            return f"{val:.1f} {unit}".replace(".0 ", " ")
    return f"{val:.1f} TB"


def html_title(path: Path) -> str | None:
    try:
        head = path.open("rb").read(16384)
    except OSError:
        return None
    for rx in (TITLE_RE, H1_RE):
        m = rx.search(head)
        if m:
            text = TAG_RE.sub(b"", m.group(1)).decode("utf-8", "replace")
            text = " ".join(text.split())
            if text:
                return text[:120]
    return None


def line_count(path: Path) -> int | None:
    try:
        with path.open("rb") as fh:
            return sum(1 for _ in fh)
    except OSError:
        return None


def main() -> int:
    files: list[dict] = []
    dirs: list[dict] = []

    for path in sorted(ROOT.rglob("*")):
        rel = path.relative_to(ROOT)
        if any(part in SKIP_DIRS for part in rel.parts):
            continue
        if path.name in SKIP_FILES:
            continue
        if path == OUT_MD or path == OUT_JSON:
            continue
        if path.is_dir():
            dirs.append({"path": rel.as_posix(), "depth": len(rel.parts)})
            continue
        if not path.is_file():
            continue

        try:
            size = path.stat().st_size
        except OSError:
            continue
        ext = path.suffix.lower()
        entry = {
            "path": rel.as_posix(),
            "dir": rel.parent.as_posix(),
            "area": rel.parts[0],
            "size": size,
            "ext": ext,
            "lines": line_count(path) if ext in TEXT_EXTS else None,
            "title": html_title(path) if ext in {".html", ".htm"} else None,
        }
        files.append(entry)

    # dir stats
    for d in dirs:
        members = [f for f in files if f["path"].startswith(d["path"] + "/")]
        d["files"] = len(members)
        d["bytes"] = sum(f["size"] for f in members)

    total_bytes = sum(f["size"] for f in files)

    # ---------- markdown ----------
    L: list[str] = []
    L.append("# FOLDER_MAP.md")
    L.append("")
    L.append("Auto-generated index of this repo. Do not edit by hand — "
             "run `python3 tools/folder_map.py`.")
    L.append("")
    L.append(f"- Generated: {datetime.now().isoformat(timespec='seconds')}")
    L.append(f"- Files indexed: {len(files)}  |  Folders: {len(dirs)}  "
             f"|  Total size: {human(total_bytes)}")
    L.append("")
    # overview: top-level areas
    L.append("## Top-level areas")
    L.append("")
    L.append("| Area | Files | Size | Contents |")
    L.append("|------|-------|------|----------|")
    areas: dict[str, dict] = {}
    for f in files:
        a = areas.setdefault(f["area"], {"files": 0, "bytes": 0, "kinds": set()})
        a["files"] += 1
        a["bytes"] += f["size"]
        a["kinds"].add(f["ext"] or "(none)")
    for name in sorted(areas):
        a = areas[name]
        kinds = ", ".join(sorted(a["kinds"]))
        label = name if name in {d["path"] for d in dirs} else f"{name} (file)"
        L.append(f"| `{label}` | {a['files']} | {human(a['bytes'])} | {kinds} |")
    L.append("")

    # directory index
    L.append("## Directory index")
    L.append("")
    L.append("| Directory | Files | Size |")
    L.append("|-----------|-------|------|")
    for d in sorted(dirs, key=lambda x: x["path"]):
        if d["files"] == 0:
            continue
        L.append(f"| `{d['path']}/` | {d['files']} | {human(d['bytes'])} |")
    L.append("")

    # artifact listing per area (deepest grouping = the area)
    L.append("## Files")
    L.append("")
    by_area: dict[str, list[dict]] = {}
    for f in files:
        by_area.setdefault(f["area"], []).append(f)
    for area in sorted(by_area):
        L.append(f"### `{area}`")
        L.append("")
        L.append("| File | Size | Lines | Title / note |")
        L.append("|------|------|-------|--------------|")
        for f in sorted(by_area[area], key=lambda x: x["path"]):
            title = f["title"] or ""
            lines = "" if f["lines"] is None else str(f["lines"])
            L.append(f"| `{f['path']}` | {human(f['size'])} | {lines} | {title} |")
        L.append("")

    OUT_MD.write_text("\n".join(L) + "\n", encoding="utf-8")
    OUT_JSON.write_text(
        json.dumps(
            {
                "generated": datetime.now().isoformat(timespec="seconds"),
                "root": str(ROOT),
                "total_bytes": total_bytes,
                "files": files,
                "dirs": dirs,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    print(f"wrote {OUT_MD.name} ({len(files)} files, {human(total_bytes)})")
    print(f"wrote {OUT_JSON.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
