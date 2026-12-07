"""Fail when the integration, the card bundle and a release tag disagree on the version.

Usage: ``python scripts/check_versions.py [vX.Y.Z]``. Home Assistant reads the version from
``manifest.json``; the cards report theirs from ``frontend/src/version.ts``; HACS takes the
release tag. A mismatch would make the version check between cards and backend lie.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    """Compare all version sources and report mismatches."""
    manifest = json.loads((ROOT / "custom_components/termoplan/manifest.json").read_text())[
        "version"
    ]
    package = json.loads((ROOT / "frontend/package.json").read_text())["version"]
    version_ts = (ROOT / "frontend/src/version.ts").read_text()
    match = re.search(r'CARDS_VERSION = "([^"]+)"', version_ts)
    cards = match.group(1) if match else "<missing>"

    found = {"manifest.json": manifest, "package.json": package, "version.ts": cards}
    if len(sys.argv) > 1:
        found["tag"] = sys.argv[1].removeprefix("v")

    if len(set(found.values())) != 1:
        print("Version mismatch: " + ", ".join(f"{k}={v}" for k, v in found.items()))
        return 1
    print(f"Versions consistent: {manifest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
