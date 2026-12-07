"""Config flow: the entry is imported from YAML; adding it from the UI is not possible."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .const import DOMAIN


class TermoplanConfigFlow(ConfigFlow, domain=DOMAIN):
    """Create the single entry from the ``termoplan:`` YAML section."""

    VERSION = 1

    async def async_step_import(self, import_data: dict[str, Any]) -> ConfigFlowResult:
        """Create the entry; its data stays empty because YAML holds the configuration."""
        return self.async_create_entry(title="Termoplan", data={})

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Explain that Termoplan is configured in YAML."""
        return self.async_abort(reason="yaml_only")
