"""Fail when the integration, the card bundle and a release tag disagree on the version.

Usage: ``python scripts/check_versions.py [vX.Y.Z]``. Home Assistant reads the version from
``manifest.json``; the cards report theirs from ``frontend/src/version.ts``; the Marketplace
takes the release tag. Versions follow PEP 440 (``0.1.0b1``); ``package.json`` needs semver, so
it holds the same version as ``0.1.0-beta.1``.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
_PEP440 = re.compile(r"^(\d+\.\d+\.\d+)(?:(a|b|rc)(\d+))?$")
_SEMVER_PRE = {"a": "alpha", "b": "beta", "rc": "rc"}


def to_semver(version: str) -> str:
    """Write a PEP 440 release or pre-release (``0.1.0b1``) as semver (``0.1.0-beta.1``).

    Raises:
        ValueError: The version is not of the supported form.
    """
    match = _PEP440.match(version)
    if match is None:
        raise ValueError(f"unsupported version {version!r}")
    release, kind, number = match.groups()
    return release if kind is None else f"{release}-{_SEMVER_PRE[kind]}.{number}"


def main() -> int:
    """Compare all version sources and report mismatches."""
    manifest = json.loads((ROOT / "custom_components/termoplan/manifest.json").read_text())[
        "version"
    ]
    package = json.loads((ROOT / "frontend/package.json").read_text())["version"]
    version_ts = (ROOT / "frontend/src/version.ts").read_text()
    match = re.search(r'CARDS_VERSION = "([^"]+)"', version_ts)
    cards = match.group(1) if match else "<missing>"

    found = {"manifest.json": manifest, "version.ts": cards}
    if package != to_semver(manifest):
        print(f"Version mismatch: package.json={package}, expected {to_semver(manifest)}")
        return 1
    if len(sys.argv) > 1:
        found["tag"] = sys.argv[1].removeprefix("v")

    if len(set(found.values())) != 1:
        print("Version mismatch: " + ", ".join(f"{k}={v}" for k, v in found.items()))
        return 1
    print(f"Versions consistent: {manifest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
