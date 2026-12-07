"""``termoplan.reload``: YAML changes without a restart, and invalid YAML keeps the old setup."""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import device_registry as dr, issue_registry as ir
import pytest

from custom_components.termoplan.const import DOMAIN

from .common import CONFIG, SALON, START, events_of, setup_termoplan, week

NEW_ROOM = {"biuro": {"name": "Biuro", "climate": "climate.biuro"}}


async def _reload(hass: HomeAssistant, yaml: dict[str, Any]) -> None:
    with patch("homeassistant.config.load_yaml_config_file", return_value=yaml):
        await hass.services.async_call(DOMAIN, "reload", blocking=True)
    await hass.async_block_till_done()


@pytest.mark.freeze_time(START)
async def test_reload_adds_and_removes_rooms_and_keeps_schedules(
    hass: HomeAssistant, device_registry: dr.DeviceRegistry
) -> None:
    hub = await setup_termoplan(hass)
    hub.async_set_schedule("sypialnia", week(), base_rev=0, user_id=None)

    await _reload(
        hass, {DOMAIN: {"rooms": {"salon": CONFIG[DOMAIN]["rooms"]["salon"], **NEW_ROOM}}}
    )

    assert sorted(hub.rooms) == ["biuro", "salon"]
    assert hass.states.get("sensor.biuro_planned_temperature") is not None
    assert hass.states.get("sensor.sypialnia_planned_temperature") is None
    entry_id = hass.config_entries.async_entries(DOMAIN)[0].entry_id
    assert device_registry.async_get_device_by_identifier((DOMAIN, "sypialnia"), entry_id) is None
    assert "sypialnia" in hub.schedules.orphaned()
    assert len(events_of(hub, "config_reloaded")) == 1

    await _reload(hass, CONFIG)

    assert hub.schedules.orphaned() == {}
    assert hass.states.get("sensor.sypialnia_planned_temperature").state == "18.0"  # type: ignore[union-attr]


async def test_invalid_yaml_keeps_running_config_and_raises_a_repair(
    hass: HomeAssistant, issue_registry: ir.IssueRegistry
) -> None:
    hub = await setup_termoplan(hass)
    invalid = {DOMAIN: {"rooms": {"salon": {"name": "Salon", "climate": "light.salon"}}}}

    with pytest.raises(HomeAssistantError):
        await _reload(hass, invalid)

    assert sorted(hub.rooms) == ["salon", "sypialnia"]
    issue = issue_registry.async_get_issue(DOMAIN, "invalid_yaml")
    assert issue is not None
    assert "light.salon" in (issue.translation_placeholders or {})["error"]

    await _reload(hass, CONFIG)

    assert issue_registry.async_get_issue(DOMAIN, "invalid_yaml") is None


async def test_removing_the_section_at_runtime_stops_all_rooms(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)

    await _reload(hass, {})

    assert hub.rooms == {}
    assert hass.states.get("sensor.salon_planned_temperature") is None


async def test_reload_requires_an_admin(hass: HomeAssistant, hass_read_only_user: Any) -> None:
    await setup_termoplan(hass)

    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            DOMAIN, "reload", blocking=True, context=Context(user_id=hass_read_only_user.id)
        )


async def test_reload_keeps_watching_climates(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)
    await _reload(hass, CONFIG)

    hass.states.async_set(SALON, "heat", {"temperature": 23})
    await hass.async_block_till_done()

    assert len(events_of(hub, "manual_change")) == 1
