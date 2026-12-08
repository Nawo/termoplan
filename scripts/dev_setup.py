"""Prepare the local development Home Assistant like a real home, then add Termoplan in its UI.

Creates the areas Salon, Sypialnia and Łazienka, puts the virtual thermostats and their
temperature sensors in them, removes a Termoplan entry left from the YAML era and adds Termoplan
through its config flow with every proposed room. Safe to re-run.

Usage: ``uv run python -m scripts.dev_setup [--url http://localhost:18123]`` after onboarding.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
from typing import Any

import aiohttp

AUTH_FILE = Path(__file__).resolve().parent.parent / "dev" / ".auth.json"
AREAS = {
    "Salon": ["climate.salon_glowica", "sensor.salon_temperatura"],
    "Sypialnia": ["climate.sypialnia_glowica", "sensor.sypialnia_temperatura"],
    "Łazienka": ["climate.lazienka_podlogowka", "sensor.lazienka_temperatura"],
}


class Client:
    """Just enough of Home Assistant's WebSocket and REST APIs."""

    def __init__(self, session: aiohttp.ClientSession, base: str, token: str) -> None:
        """Remember the session and credentials."""
        self.session = session
        self.base = base
        self.headers = {"Authorization": f"Bearer {token}"}
        self.socket: aiohttp.ClientWebSocketResponse | None = None
        self.next_id = 0

    async def connect(self) -> None:
        """Open and authenticate the WebSocket."""
        self.socket = await self.session.ws_connect(
            f"{self.base.replace('http', 'ws', 1)}/api/websocket"
        )
        await self.socket.receive_json()
        await self.socket.send_json(
            {"type": "auth", "access_token": self.headers["Authorization"][7:]}
        )
        reply = await self.socket.receive_json()
        if reply.get("type") != "auth_ok":
            raise SystemExit(f"Authentication failed: {reply}")

    async def call(self, message: dict[str, Any]) -> Any:
        """Send a command and return its result."""
        if self.socket is None:
            raise RuntimeError("connect() first")
        self.next_id += 1
        await self.socket.send_json({"id": self.next_id, **message})
        while True:
            reply = await self.socket.receive_json()
            if reply.get("id") == self.next_id and reply.get("type") == "result":
                if not reply.get("success"):
                    raise SystemExit(f"{message['type']} failed: {reply.get('error')}")
                return reply.get("result")

    async def rest(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        """Call the REST API."""
        async with self.session.request(
            method, f"{self.base}{path}", json=body, headers=self.headers
        ) as response:
            response.raise_for_status()
            return await response.json()


async def access_token(session: aiohttp.ClientSession, base: str) -> str:
    """A fresh access token from the refresh token saved by onboarding."""
    auth = json.loads(AUTH_FILE.read_text())
    async with session.post(
        f"{base}/auth/token",
        data={
            "grant_type": "refresh_token",
            "refresh_token": auth["refresh_token"],
            "client_id": auth["client_id"],
        },
    ) as response:
        response.raise_for_status()
        return str((await response.json())["access_token"])


async def main(base: str) -> None:
    """Areas, entity assignments and the Termoplan entry."""
    async with aiohttp.ClientSession() as session:
        client = Client(session, base, await access_token(session, base))
        await client.connect()

        areas = {
            a["name"]: a["area_id"]
            for a in await client.call({"type": "config/area_registry/list"})
        }
        for name, entity_ids in AREAS.items():
            if name not in areas:
                created = await client.call({"type": "config/area_registry/create", "name": name})
                areas[name] = created["area_id"]
            for entity_id in entity_ids:
                await client.call(
                    {
                        "type": "config/entity_registry/update",
                        "entity_id": entity_id,
                        "area_id": areas[name],
                    }
                )

        entries = await client.rest("GET", "/api/config/config_entries/entry?domain=termoplan")
        for entry in entries:
            if entry["source"] == "import":
                await client.rest("DELETE", f"/api/config/config_entries/entry/{entry['entry_id']}")
                print("Removed the Termoplan entry imported from YAML.")
        if any(entry["source"] != "import" for entry in entries):
            print("Termoplan is already set up.")
            return

        form = await client.rest(
            "POST", "/api/config/config_entries/flow", {"handler": "termoplan"}
        )
        if form.get("type") != "form":
            raise SystemExit(f"Unexpected config flow result: {form}")
        options = form["data_schema"][0]["selector"]["select"]["options"]
        keys = [option["value"] for option in options]
        result = await client.rest(
            "POST", f"/api/config/config_entries/flow/{form['flow_id']}", {"rooms": keys}
        )
        if result.get("type") != "create_entry":
            raise SystemExit(f"Unexpected config flow result: {result}")
        print(f"Termoplan added with rooms: {', '.join(keys)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://localhost:18123")
    asyncio.run(main(parser.parse_args().url.rstrip("/")))
