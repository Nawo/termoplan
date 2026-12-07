"""Loading the integration: config entry, devices, entities and static repairs."""

from __future__ import annotations

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import (
    device_registry as dr,
    entity_registry as er,
    issue_registry as ir,
)
from homeassistant.setup import async_setup_component
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM
from pytest_homeassistant.common import MockConfigEntry

from custom_components.termoplan.const import DOMAIN

from .common import CONFIG, setup_termoplan


async def test_yaml_creates_one_entry_with_a_device_per_room(
    hass: HomeAssistant,
    device_registry: dr.DeviceRegistry,
    entity_registry: er.EntityRegistry,
) -> None:
    await setup_termoplan(hass)

    entries = hass.config_entries.async_entries(DOMAIN)
    assert len(entries) == 1
    assert entries[0].source == config_entries.SOURCE_IMPORT
    assert entries[0].state is config_entries.ConfigEntryState.LOADED
    devices = dr.async_entries_for_config_entry(device_registry, entries[0].entry_id)
    assert {d.name for d in devices} == {"Salon", "Sypialnia"}
    assert {
        e.unique_id for e in er.async_entries_for_config_entry(entity_registry, entries[0].entry_id)
    } == {
        f"{room}_{kind}"
        for room in ("salon", "sypialnia")
        for kind in (
            "planned_temperature",
            "next_temperature",
            "next_change",
            "manual_override",
            "control",
        )
    }
    assert hass.states.get("sensor.salon_planned_temperature") is not None
    assert hass.states.get("switch.sypialnia_control") is not None


async def test_existing_entry_is_reused(hass: HomeAssistant) -> None:
    MockConfigEntry(domain=DOMAIN, source=config_entries.SOURCE_IMPORT).add_to_hass(hass)

    await setup_termoplan(hass)

    assert len(hass.config_entries.async_entries(DOMAIN)) == 1


async def test_entry_is_removed_with_the_yaml_section(hass: HomeAssistant) -> None:
    MockConfigEntry(domain=DOMAIN, source=config_entries.SOURCE_IMPORT).add_to_hass(hass)

    assert await async_setup_component(hass, DOMAIN, {})
    await hass.async_block_till_done()

    assert hass.config_entries.async_entries(DOMAIN) == []


async def test_entry_cannot_be_added_from_the_ui(hass: HomeAssistant) -> None:
    await setup_termoplan(hass)

    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] in {"yaml_only", "single_instance_allowed"}


async def test_user_flow_explains_yaml(hass: HomeAssistant) -> None:
    await hass.config.async_set_time_zone("UTC")

    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "yaml_only"


async def test_devices_of_removed_rooms_are_detached(
    hass: HomeAssistant, device_registry: dr.DeviceRegistry
) -> None:
    entry = MockConfigEntry(domain=DOMAIN, source=config_entries.SOURCE_IMPORT)
    entry.add_to_hass(hass)
    stale = device_registry.async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={(DOMAIN, "garage")}, name="Garage"
    )

    await setup_termoplan(hass)

    assert device_registry.async_get(stale.id) is None


async def test_non_celsius_system_raises_a_repair(
    hass: HomeAssistant, issue_registry: ir.IssueRegistry
) -> None:
    hass.config.units = US_CUSTOMARY_SYSTEM

    await setup_termoplan(hass)

    assert issue_registry.async_get_issue(DOMAIN, "unit_mismatch") is not None


async def test_disabling_observation_raises_a_repair(
    hass: HomeAssistant, issue_registry: ir.IssueRegistry
) -> None:
    await setup_termoplan(hass, {DOMAIN: {**CONFIG[DOMAIN], "observation_only": False}})

    assert issue_registry.async_get_issue(DOMAIN, "control_not_available") is not None
    assert issue_registry.async_get_issue(DOMAIN, "unit_mismatch") is None


async def test_unload_stops_rooms(hass: HomeAssistant) -> None:
    hub = await setup_termoplan(hass)
    entry = hass.config_entries.async_entries(DOMAIN)[0]

    assert await hass.config_entries.async_unload(entry.entry_id)

    assert hub.rooms == {}
    assert entry.state is config_entries.ConfigEntryState.NOT_LOADED
