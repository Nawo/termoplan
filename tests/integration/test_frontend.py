"""Serving the card bundle and its loader."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL
from homeassistant.core import HomeAssistant
import pytest
from pytest_homeassistant.typing import ClientSessionGenerator

from custom_components.termoplan.frontend_files import LOADER_URL, MISSING_BUNDLE_JS

from .common import setup_termoplan

BUNDLE = "termoplan-cards.AbC123.js"


def _build(directory: Path, manifest: object) -> Path:
    (directory / ".vite").mkdir(parents=True)
    (directory / ".vite" / "manifest.json").write_text(json.dumps(manifest))
    (directory / BUNDLE).write_text("export {};\n")
    return directory


ENTRY = {
    "src/termoplan-cards.ts": {
        "file": BUNDLE,
        "name": "termoplan-cards",
        "src": "src/termoplan-cards.ts",
        "isEntry": True,
    }
}


async def test_loader_imports_the_current_bundle_without_caching(
    hass: HomeAssistant, hass_client_no_auth: ClientSessionGenerator, tmp_path: Path
) -> None:
    with patch("custom_components.termoplan.frontend_files.FRONTEND_DIR", _build(tmp_path, ENTRY)):
        await setup_termoplan(hass)
        client = await hass_client_no_auth()

        loader = await client.get(LOADER_URL)
        bundle = await client.get(f"/termoplan/frontend/{BUNDLE}")

    assert loader.status == 200
    assert loader.headers["Cache-Control"] == "no-cache"
    assert loader.headers["Content-Type"].startswith("text/javascript")
    assert await loader.text() == f'import "/termoplan/frontend/{BUNDLE}";\n'
    assert bundle.status == 200
    assert bundle.headers["Cache-Control"].startswith("public, max-age=")
    assert LOADER_URL in hass.data[DATA_EXTRA_MODULE_URL].urls


@pytest.mark.parametrize(
    ("manifest", "logged"),
    [
        pytest.param(None, "", id="not-built"),
        pytest.param("{not json", "Cannot read the card bundle manifest", id="broken"),
        pytest.param({"other.ts": {"file": "x.js", "isEntry": True}}, "has no", id="no-entry"),
        pytest.param(["not", "an", "object"], "has no", id="not-an-object"),
        pytest.param(
            {"e": {**ENTRY["src/termoplan-cards.ts"], "file": "../escape.js"}},
            "has no",
            id="path-in-file",
        ),
    ],
)
async def test_loader_reports_a_missing_bundle(
    hass: HomeAssistant,
    hass_client_no_auth: ClientSessionGenerator,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    manifest: object,
    logged: str,
) -> None:
    if manifest is not None:
        (tmp_path / ".vite").mkdir()
        text = manifest if isinstance(manifest, str) else json.dumps(manifest)
        (tmp_path / ".vite" / "manifest.json").write_text(text)
    with patch("custom_components.termoplan.frontend_files.FRONTEND_DIR", tmp_path):
        await setup_termoplan(hass)
        client = await hass_client_no_auth()
        loader = await client.get(LOADER_URL)

    assert await loader.text() == MISSING_BUNDLE_JS
    assert logged in caplog.text
