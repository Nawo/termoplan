"""Diagnostics download."""

from __future__ import annotations

from homeassistant.core import HomeAssistant
import pytest
from pytest_homeassistant.components.diagnostics import get_diagnostics_for_config_entry
from pytest_homeassistant.typing import ClientSessionGenerator

from custom_components.termoplan.const import DOMAIN

from .common import SALON, START, VERSION, setup_termoplan, week


@pytest.mark.freeze_time(START)
async def test_diagnostics_cover_rooms_devices_and_events(
    hass: HomeAssistant, hass_client: ClientSessionGenerator
) -> None:
    hub = await setup_termoplan(
        hass,
        {
            DOMAIN: {
                "rooms": {
                    "salon": {"name": "Salon", "climate": SALON, "temperature": "sensor.missing"}
                }
            }
        },
    )
    hub.async_set_schedule("salon", week(), base_rev=0, user_id="u")
    entry = hass.config_entries.async_entries(DOMAIN)[0]

    data = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    assert data["version"] == VERSION
    assert data["rooms"]["salon"]["planned"] == 180
    assert data["revisions"]["salon"][0]["rev"] == 1
    assert data["devices"] == {
        SALON: {
            "state": "heat",
            "attributes": {"temperature": 20.0},
            "last_changed": "2027-01-04T04:00:00+00:00",
            "last_updated": "2027-01-04T04:00:00+00:00",
        },
        "sensor.missing": None,
    }
    assert [e["type"] for e in data["events"]] == [
        "would_command",
        "schedule_changed",
    ]
    assert data["orphaned_schedules"] == {}
