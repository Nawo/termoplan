"""Version strings across manifest.json, package.json and tags."""

from __future__ import annotations

import pytest
from scripts.check_versions import to_semver


@pytest.mark.parametrize(
    ("pep440", "semver"),
    [
        pytest.param("1.2.3", "1.2.3", id="release"),
        pytest.param("0.1.0a2", "0.1.0-alpha.2", id="alpha"),
        pytest.param("0.1.0b1", "0.1.0-beta.1", id="beta"),
        pytest.param("2.0.0rc10", "2.0.0-rc.10", id="rc"),
    ],
)
def test_to_semver(pep440: str, semver: str) -> None:
    assert to_semver(pep440) == semver


def test_to_semver_rejects_other_forms() -> None:
    with pytest.raises(ValueError, match="unsupported"):
        to_semver("1.2.3.dev4")
