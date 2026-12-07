"""Load the shared vectors from ``spec/vectors`` for parametrised tests."""

from __future__ import annotations

from datetime import datetime
import json
from pathlib import Path
from typing import Any

import pytest

VECTORS = Path(__file__).resolve().parents[2] / "spec" / "vectors"


def load(name: str) -> dict[str, Any]:
    """Return one vector file as decoded JSON."""
    data: dict[str, Any] = json.loads((VECTORS / name).read_text(encoding="utf-8"))
    return data


def cases(items: list[dict[str, Any]]) -> list[Any]:
    """Wrap vector cases in ``pytest.param`` with the vector id as the test id."""
    return [pytest.param(item, id=item["id"]) for item in items]


def instant(text: str) -> datetime:
    """Parse an ISO 8601 UTC instant from a vector."""
    return datetime.fromisoformat(text)
