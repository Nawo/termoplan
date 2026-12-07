"""Termoplan: weekly heating schedules for Home Assistant.

Rooms are declared in YAML under the ``termoplan:`` key. The full schema, the
config-entry import and the runtime arrive in later milestones; this module only
makes the integration loadable so the tooling and CI can be exercised end to end.
"""

from homeassistant.core import HomeAssistant
from homeassistant.helpers.typing import ConfigType
import voluptuous as vol

from .const import DOMAIN

CONFIG_SCHEMA = vol.Schema({DOMAIN: vol.Schema({})}, extra=vol.ALLOW_EXTRA)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Set up Termoplan from YAML."""
    return True
