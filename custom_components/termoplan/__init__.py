"""Termoplan: weekly heating schedules per room.

Termoplan is set up in Home Assistant's UI: the config flow proposes rooms from areas, and the
options ("Configure") edit them. Every change reloads the entry; Home Assistant keeps running.
"""

from __future__ import annotations

import logging

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryError
from homeassistant.helpers import config_validation as cv, device_registry as dr
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration
import probatio

from .config import EMPTY_CONFIG, TermoplanConfig, parse_options
from .const import DOMAIN
from .frontend_files import async_register_frontend
from .hub import DATA_HUB, TermoplanHub, async_resolve_time_zone
from .storage import RuntimeStore, ScheduleStore
from .websocket import async_register_websocket_commands

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

PLATFORMS = [Platform.BINARY_SENSOR, Platform.BUTTON, Platform.SENSOR, Platform.SWITCH]

type TermoplanConfigEntry = ConfigEntry[TermoplanHub]


_LOGGER = logging.getLogger(__name__)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Create the hub, which outlives reloads of the entry (stores, card subscriptions)."""
    schedules = ScheduleStore(hass)
    runtime = RuntimeStore(hass)
    await schedules.async_load()
    await runtime.async_load()
    integration = await async_get_integration(hass, DOMAIN)
    time_zone = await async_resolve_time_zone(hass)
    if time_zone is None:
        _LOGGER.error("Cannot load the time zone %s", hass.config.time_zone)
        return False
    hass.data[DATA_HUB] = TermoplanHub(
        hass,
        EMPTY_CONFIG,
        schedules,
        runtime,
        version=str(integration.version),
        time_zone=time_zone,
    )
    async_register_websocket_commands(hass)
    await async_register_frontend(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: TermoplanConfigEntry) -> bool:
    """Apply the entry's options and start the rooms and their entities."""
    try:
        config = parse_options(entry.options)
    except probatio.Invalid as err:
        raise ConfigEntryError(
            translation_domain=DOMAIN,
            translation_key="invalid_options",
            translation_placeholders={"error": str(err)},
        ) from err
    hub = hass.data[DATA_HUB]
    hub.async_update_config(config)
    entry.runtime_data = hub
    _remove_stale_devices(hass, entry, config)
    hub.async_start()
    entry.async_on_unload(hub.async_stop)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: TermoplanConfigEntry) -> bool:
    """Stop the rooms and remove their entities."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


def _remove_stale_devices(
    hass: HomeAssistant, entry: TermoplanConfigEntry, config: TermoplanConfig
) -> None:
    """Remove devices of rooms that are no longer configured (each belongs to this entry only)."""
    registry = dr.async_get(hass)
    configured = {(DOMAIN, room.key) for room in config.rooms}
    for device in dr.async_entries_for_config_entry(registry, entry.entry_id):
        if not device.identifiers & configured:
            registry.async_remove_device(device.id)
