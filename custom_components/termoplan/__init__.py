"""Termoplan: weekly heating schedules per room.

Rooms are configured in ``configuration.yaml``; the YAML section is the single source of truth.
A hidden config entry, imported from YAML, gives the rooms devices, registry entities,
diagnostics and repairs. ``termoplan.reload`` applies YAML changes without a restart.
"""

from __future__ import annotations

from homeassistant.config_entries import SOURCE_IMPORT, ConfigEntry
from homeassistant.const import SERVICE_RELOAD, Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ConfigValidationError
from homeassistant.helpers import device_registry as dr, issue_registry as ir
from homeassistant.helpers.reload import async_integration_yaml_config
from homeassistant.helpers.service import async_register_admin_service
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .config import CONFIG_SCHEMA, TermoplanConfig, parse_config
from .const import DOMAIN
from .frontend_files import async_register_frontend
from .hub import DATA_HUB, ISSUE_INVALID_YAML, TermoplanHub
from .storage import RuntimeStore, ScheduleStore
from .websocket import async_register_websocket_commands

__all__ = ["CONFIG_SCHEMA"]

PLATFORMS = [Platform.BINARY_SENSOR, Platform.SENSOR, Platform.SWITCH]

type TermoplanConfigEntry = ConfigEntry[TermoplanHub]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Set up Termoplan from YAML."""
    if DOMAIN not in config:
        # The section was removed: drop the imported entry so no orphaned devices stay behind.
        # Schedules stay in storage and come back if the section returns.
        for entry in hass.config_entries.async_entries(DOMAIN):
            await hass.config_entries.async_remove(entry.entry_id)
        return True

    schedules = ScheduleStore(hass)
    runtime = RuntimeStore(hass)
    await schedules.async_load()
    await runtime.async_load()
    integration = await async_get_integration(hass, DOMAIN)
    hub = TermoplanHub(
        hass, parse_config(config[DOMAIN]), schedules, runtime, str(integration.version)
    )
    hass.data[DATA_HUB] = hub
    hub.async_check_static_issues()

    async_register_websocket_commands(hass)
    await async_register_frontend(hass)

    async def _async_reload(_call: ServiceCall) -> None:
        await _async_reload_yaml(hass, hub)

    async_register_admin_service(hass, DOMAIN, SERVICE_RELOAD, _async_reload)

    if not hass.config_entries.async_entries(DOMAIN):
        hass.async_create_task(
            hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_IMPORT}, data={}),
            eager_start=True,
        )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: TermoplanConfigEntry) -> bool:
    """Start the rooms and their entities."""
    hub = hass.data[DATA_HUB]
    entry.runtime_data = hub
    _remove_stale_devices(hass, entry, hub.config)
    hub.async_start()
    entry.async_on_unload(hub.async_stop)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: TermoplanConfigEntry) -> bool:
    """Stop the rooms and remove their entities."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def _async_reload_yaml(hass: HomeAssistant, hub: TermoplanHub) -> None:
    """Apply the current YAML section; on errors keep the running configuration."""
    try:
        config = await async_integration_yaml_config(hass, DOMAIN, raise_on_failure=True)
    except ConfigValidationError as err:
        ir.async_create_issue(
            hass,
            DOMAIN,
            ISSUE_INVALID_YAML,
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key=ISSUE_INVALID_YAML,
            translation_placeholders={"error": str(err)},
        )
        raise
    ir.async_delete_issue(hass, DOMAIN, ISSUE_INVALID_YAML)
    section = config.get(DOMAIN)
    if section is None:
        # Removing the section at runtime keeps the stored schedules and stops all rooms; the
        # entry itself goes away at the next start.
        section = CONFIG_SCHEMA({DOMAIN: {}})[DOMAIN]
    hub.async_update_config(parse_config(section))
    for entry in hass.config_entries.async_entries(DOMAIN):
        await hass.config_entries.async_reload(entry.entry_id)


def _remove_stale_devices(
    hass: HomeAssistant, entry: TermoplanConfigEntry, config: TermoplanConfig
) -> None:
    """Remove devices of rooms that are no longer configured (each belongs to this entry only)."""
    registry = dr.async_get(hass)
    configured = {(DOMAIN, room.key) for room in config.rooms}
    for device in dr.async_entries_for_config_entry(registry, entry.entry_id):
        if not device.identifiers & configured:
            registry.async_remove_device(device.id)
