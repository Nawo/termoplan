"""Helpers for integration tests."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_TEMPERATURE
from homeassistant.core import Context, HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.termoplan.const import DOMAIN
from custom_components.termoplan.hub import DATA_HUB, TermoplanHub
from custom_components.termoplan.model.schedule import DAY_KEYS, Week, parse_week

VERSION: str = json.loads(
    (Path(__file__).resolve().parents[2] / "custom_components/termoplan/manifest.json").read_text()
)["version"]
TZ = "Europe/Warsaw"
SALON = "climate.salon"
SYPIALNIA = "climate.sypialnia"
# Monday 2027-01-04 05:00 in Warsaw (CET): the plan below is at 18.0 until 06:00.
START = "2027-01-04T04:00:00+00:00"


def room(key: str, name: str, *climate: str, **extra: str | None) -> dict[str, Any]:
    """A room as stored in the config entry's options."""
    return {"key": key, "name": name, "climate": list(climate), **extra}


OPTIONS: dict[str, Any] = {
    "rooms": [
        room("salon", "Salon", SALON, color="blue"),
        room("sypialnia", "Sypialnia", SYPIALNIA),
    ]
}

# Every day: 18.0 from 00:00, 21.0 from 06:00, 18.0 from 22:00.
DAY = [(0, 180), (360, 210), (1320, 180)]


def week_json(points: list[tuple[int, int]] = DAY) -> dict[str, list[dict[str, int]]]:
    """The JSON form of a week with the same points every day."""
    return {key: [{"minute": m, "tenths": t} for m, t in points] for key in DAY_KEYS}


def week(points: list[tuple[int, int]] = DAY) -> Week:
    """A parsed week with the same points every day."""
    return parse_week(week_json(points))


def set_climate(
    hass: HomeAssistant,
    entity_id: str,
    tenths: int | None,
    *,
    state: str = "heat",
    context: Context | None = None,
) -> None:
    """Set a climate entity's state with the given target temperature."""
    attributes = {} if tenths is None else {ATTR_TEMPERATURE: tenths / 10}
    hass.states.async_set(entity_id, state, attributes, context=context)


async def setup_termoplan(
    hass: HomeAssistant, options: dict[str, Any] | None = None
) -> TermoplanHub:
    """Set up Termoplan in Warsaw time with both climate entities present."""
    await hass.config.async_set_time_zone(TZ)
    set_climate(hass, SALON, 200)
    set_climate(hass, SYPIALNIA, 190)
    entry = MockConfigEntry(
        domain=DOMAIN, title="Termoplan", options=OPTIONS if options is None else options
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return hass.data[DATA_HUB]


def entry_of(hass: HomeAssistant) -> ConfigEntry:
    """The Termoplan config entry."""
    entries = hass.config_entries.async_entries(DOMAIN)
    assert len(entries) == 1
    return entries[0]


def events_of(hub: TermoplanHub, event_type: str) -> list[dict[str, Any]]:
    """Logged events of one type, oldest first."""
    return [
        e.as_dict() for e in reversed(hub.runtime.events(limit=1000)) if e.type.value == event_type
    ]
