"""Tests for loading the Termoplan integration."""

from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from custom_components.termoplan.const import DOMAIN


async def test_setup_with_empty_yaml_section(hass: HomeAssistant) -> None:
    """The integration loads with an empty ``termoplan:`` section."""
    assert await async_setup_component(hass, DOMAIN, {DOMAIN: {}})
    await hass.async_block_till_done()

    assert DOMAIN in hass.config.components
