"""Loading the config entry: devices, entities, reloads after option changes and repairs."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.helpers import (
    device_registry as dr,
    entity_registry as er,
    issue_registry as ir,
)
from homeassistant.setup import async_setup_component
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM
import pytest
from pytest_homeassistant.common import MockConfigEntry

from custom_components.termoplan.const import DOMAIN

from .common import OPTIONS, START, entry_of, events_of, room, setup_termoplan, week


async def test_entry_creates_a_device_per_room(
    hass: HomeAssistant,
    device_registry: dr.DeviceRegistry,
    entity_registry: er.EntityRegistry,
) -> None:
    await setup_termoplan(hass)

    entry = entry_of(hass)
    assert entry.state is config_entries.ConfigEntryState.LOADED
    devices = dr.async_entries_for_config_entry(device_registry, entry.entry_id)
    assert {d.name for d in devices} == {"Salon", "Sypialnia"}
    assert {
        e.unique_id for e in er.async_entries_for_config_entry(entity_registry, entry.entry_id)
    } == {
        f"{key}_{kind}"
        for key in ("salon", "sypialnia")
        for kind in (
            "planned_temperature",
            "next_temperature",
            "next_change",
            "manual_override",
            "control",
            "resume_schedule",
        )
    }
    assert hass.states.get("sensor.salon_planned_temperature") is not None
    assert hass.states.get("switch.sypialnia_control") is not None


@pytest.mark.freeze_time(START)
async def test_option_changes_reload_rooms_and_keep_schedules(
    hass: HomeAssistant, device_registry: dr.DeviceRegistry
) -> None:
    hub = await setup_termoplan(hass)
    hub.async_set_schedule("sypialnia", week(), base_rev=0, user_id=None)
    entry = entry_of(hass)

    hass.config_entries.async_update_entry(
        entry, options={"rooms": [OPTIONS["rooms"][0], room("biuro", "Biuro", "climate.biuro")]}
    )
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    assert sorted(hub.rooms) == ["biuro", "salon"]
    assert hass.states.get("sensor.biuro_planned_temperature") is not None
    assert hass.states.get("sensor.sypialnia_planned_temperature") is None
    assert (
        device_registry.async_get_device_by_identifier((DOMAIN, "sypialnia"), entry.entry_id)
        is None
    )
    assert "sypialnia" in hub.schedules.orphaned()
    assert len(events_of(hub, "config_reloaded")) == 1

    hass.config_entries.async_update_entry(entry, options=OPTIONS)
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    assert hub.schedules.orphaned() == {}
    state = hass.states.get("sensor.sypialnia_planned_temperature")
    assert state is not None
    assert state.state == "18.0"


async def test_a_reload_without_changes_logs_nothing(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)

    await hass.config_entries.async_reload(entry_of(hass).entry_id)
    await hass.async_block_till_done()

    assert events_of(hub, "config_reloaded") == []


@pytest.mark.parametrize(
    "options",
    [
        pytest.param({"rooms": [room("salon", "Salon", "light.salon")]}, id="wrong-domain"),
        pytest.param(
            {"rooms": [room("a", "A", "climate.x"), room("b", "B", "climate.x")]},
            id="climate-twice",
        ),
    ],
)
async def test_invalid_options_stop_the_entry(hass: HomeAssistant, options: dict[str, Any]) -> None:
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)

    assert not await hass.config_entries.async_setup(entry.entry_id)

    assert entry.state is config_entries.ConfigEntryState.SETUP_ERROR


async def test_yaml_is_ignored_with_a_hint(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    assert await async_setup_component(hass, DOMAIN, {DOMAIN: {"rooms": {}}})

    assert "termoplan" in caplog.text
    assert hass.config_entries.async_entries(DOMAIN) == []


async def test_setup_fails_clearly_without_a_loadable_time_zone(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    with patch("custom_components.termoplan.async_resolve_time_zone", AsyncMock(return_value=None)):
        assert not await async_setup_component(hass, DOMAIN, {})

    assert "Cannot load the time zone" in caplog.text


async def test_devices_of_removed_rooms_are_removed(
    hass: HomeAssistant, device_registry: dr.DeviceRegistry
) -> None:
    entry = MockConfigEntry(domain=DOMAIN, options=OPTIONS)
    entry.add_to_hass(hass)
    stale = device_registry.async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={(DOMAIN, "garage")}, name="Garage"
    )

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert device_registry.async_get(stale.id) is None


async def test_non_celsius_system_raises_a_repair(
    hass: HomeAssistant, issue_registry: ir.IssueRegistry
) -> None:
    hass.config.units = US_CUSTOMARY_SYSTEM

    await setup_termoplan(hass)

    assert issue_registry.async_get_issue(DOMAIN, "unit_mismatch") is not None


async def test_a_celsius_system_has_no_unit_repair(
    hass: HomeAssistant, issue_registry: ir.IssueRegistry
) -> None:
    await setup_termoplan(hass, {**OPTIONS, "observation_only": False})

    assert issue_registry.async_get_issue(DOMAIN, "unit_mismatch") is None


async def test_unload_stops_rooms(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)
    entry = entry_of(hass)

    assert await hass.config_entries.async_unload(entry.entry_id)

    assert hub.rooms == {}
    assert entry.state is config_entries.ConfigEntryState.NOT_LOADED
