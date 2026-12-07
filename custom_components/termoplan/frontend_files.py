"""Serving the dashboard cards.

The card bundle is built with a content hash in its file name and served with a long cache. A
tiny loader at a fixed URL, registered as an extra frontend module and sent with
``Cache-Control: no-cache``, imports the current bundle. A new card version therefore needs only a
browser reload, never a Home Assistant restart.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Final

from aiohttp import web
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import KEY_HASS, HomeAssistantView, StaticPathConfig
from homeassistant.core import HomeAssistant

_LOGGER = logging.getLogger(__name__)

URL_BASE: Final = "/termoplan"
LOADER_URL: Final = f"{URL_BASE}/loader.js"
BUNDLE_URL: Final = f"{URL_BASE}/frontend"
FRONTEND_DIR: Final = Path(__file__).parent / "frontend"
ENTRY_NAME: Final = "termoplan-cards"
MISSING_BUNDLE_JS: Final = (
    'console.error("Termoplan: the card bundle is missing; build the frontend or reinstall.");\n'
)


async def async_register_frontend(hass: HomeAssistant) -> None:
    """Serve the bundle and load it on every dashboard."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(BUNDLE_URL, str(FRONTEND_DIR), cache_headers=True)]
    )
    hass.http.register_view(LoaderView())
    add_extra_js_url(hass, LOADER_URL)


def bundle_file(frontend_dir: Path) -> str | None:
    """Return the current bundle's file name from the Vite manifest, if the cards are built."""
    try:
        manifest = json.loads((frontend_dir / ".vite" / "manifest.json").read_text("utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as err:
        # The message says what is wrong with the file; a traceback would add nothing.
        _LOGGER.error("Cannot read the card bundle manifest: %s", err)  # noqa: TRY400
        return None
    for chunk in manifest.values() if isinstance(manifest, dict) else ():
        if isinstance(chunk, dict) and chunk.get("isEntry") and chunk.get("name") == ENTRY_NAME:
            file = chunk.get("file")
            if isinstance(file, str) and "/" not in file:
                return file
    _LOGGER.error("The card bundle manifest has no %s entry", ENTRY_NAME)
    return None


class LoaderView(HomeAssistantView):
    """Import the current card bundle; never cached, so updates apply on the next page load."""

    url = LOADER_URL
    name = "termoplan:loader"
    # Browsers load module scripts from the page without the auth token; the loader is public
    # like the rest of the frontend code and contains no data.
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        """Return a one-line module that imports the bundle."""
        hass = request.app[KEY_HASS]
        file = await hass.async_add_executor_job(bundle_file, FRONTEND_DIR)
        body = MISSING_BUNDLE_JS if file is None else f'import "{BUNDLE_URL}/{file}";\n'
        return web.Response(
            text=body,
            content_type="text/javascript",
            headers={"Cache-Control": "no-cache"},
        )
