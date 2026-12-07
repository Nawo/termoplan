"""The model package must stay pure: standard library and its own modules only."""

from __future__ import annotations

import ast
from pathlib import Path
import sys

import pytest

MODEL = Path(__file__).resolve().parents[2] / "custom_components" / "termoplan" / "model"


def _imported_roots(path: Path) -> set[str]:
    roots: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            roots.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            roots.add(node.module.split(".")[0])
    return roots


def test_import_scanner_sees_absolute_imports(tmp_path: Path) -> None:
    source = tmp_path / "sample.py"
    source.write_text(
        "import os.path\nfrom homeassistant.core import HomeAssistant\nfrom . import schedule\n"
    )

    assert _imported_roots(source) == {"os", "homeassistant"}


def test_model_package_is_not_empty() -> None:
    assert {p.name for p in MODEL.glob("*.py")} >= {"schedule.py", "timeline.py", "zoned.py"}


@pytest.mark.parametrize("path", [pytest.param(p, id=p.name) for p in sorted(MODEL.glob("*.py"))])
def test_model_imports_only_standard_library(path: Path) -> None:
    allowed = sys.stdlib_module_names | {"__future__"}

    assert _imported_roots(path) <= allowed
