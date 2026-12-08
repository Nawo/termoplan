"""Setting Termoplan up in the UI: rooms proposed from areas, then edited under "Configure".

Every change saves the entry's options and reloads Termoplan; Home Assistant keeps running.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
    OptionsFlowWithReload,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import callback
from homeassistant.helpers.selector import (
    BooleanSelector,
    EntitySelector,
    EntitySelectorConfig,
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
)
from homeassistant.util import slugify
import probatio

from .config import EMPTY_CONFIG, RoomConfig, TermoplanConfig, parse_options
from .const import (
    COLOR_NAMES,
    CONF_CLIMATE,
    CONF_COLOR,
    CONF_EDIT_PERMISSION,
    CONF_HEATING,
    CONF_OBSERVATION_ONLY,
    CONF_OUTDOOR_TEMPERATURE,
    CONF_ROOMS,
    CONF_TEMPERATURE,
    DOMAIN,
    EditPermission,
)
from .discovery import discover_rooms, free_key

CONF_ROOM = "room"


def _room_options(rooms: tuple[RoomConfig, ...] | list[RoomConfig]) -> list[SelectOptionDict]:
    return [
        SelectOptionDict(value=room.key, label=f"{room.name} ({', '.join(room.climate)})")
        for room in rooms
    ]


def _choose_rooms(rooms: list[RoomConfig], *, selected: bool) -> probatio.Schema:
    return probatio.Schema(
        {
            probatio.Required(
                CONF_ROOMS, default=[room.key for room in rooms] if selected else []
            ): SelectSelector(
                SelectSelectorConfig(
                    options=_room_options(rooms), multiple=True, mode=SelectSelectorMode.LIST
                )
            )
        }
    )


class TermoplanConfigFlow(ConfigFlow, domain=DOMAIN):
    """Create the single entry with the rooms found in Home Assistant's areas."""

    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Rooms and settings are edited under "Configure"."""
        return TermoplanOptionsFlow()

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Offer the proposed rooms; all are selected at first."""
        proposals = discover_rooms(self.hass)
        if not proposals:
            return self.async_abort(reason="no_climate")
        errors: dict[str, str] = {}
        if user_input is not None:
            chosen = tuple(room for room in proposals if room.key in user_input[CONF_ROOMS])
            if chosen:
                config = replace(EMPTY_CONFIG, rooms=chosen)
                return self.async_create_entry(
                    title="Termoplan", data={}, options=config.as_options()
                )
            errors["base"] = "no_rooms"
        return self.async_show_form(
            step_id="user",
            data_schema=_choose_rooms(proposals, selected=True),
            errors=errors,
            description_placeholders={"count": str(len(proposals))},
        )


class TermoplanOptionsFlow(OptionsFlowWithReload):
    """Edit, add, remove or rediscover rooms, and change the general settings."""

    def __init__(self) -> None:
        """Start without a room being edited."""
        self._editing: str | None = None

    @property
    def _config(self) -> TermoplanConfig:
        return parse_options(self.config_entry.options)

    def _save(self, config: TermoplanConfig) -> ConfigFlowResult:
        return self.async_create_entry(data=config.as_options())

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Choose what to change."""
        return self.async_show_menu(
            step_id="init",
            menu_options=["edit_room", "add_room", "remove_room", "discover", "settings"],
        )

    async def async_step_edit_room(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Pick the room to edit."""
        rooms = self._config.rooms
        if not rooms:
            return self.async_abort(reason="no_rooms")
        if user_input is not None:
            self._editing = user_input[CONF_ROOM]
            return await self.async_step_room()
        return self.async_show_form(
            step_id="edit_room",
            data_schema=probatio.Schema(
                {
                    probatio.Required(CONF_ROOM): SelectSelector(
                        SelectSelectorConfig(
                            options=_room_options(rooms), mode=SelectSelectorMode.LIST
                        )
                    )
                }
            ),
        )

    async def async_step_add_room(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Add a room by hand."""
        self._editing = None
        return await self.async_step_room()

    async def async_step_room(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Name, devices and colour of a room (new or edited)."""
        config = self._config
        current = config.room(self._editing) if self._editing is not None else None
        errors: dict[str, str] = {}
        if user_input is not None:
            climate = tuple(user_input.get(CONF_CLIMATE, []))
            others = {e for room in config.rooms if room is not current for e in room.climate}
            if not climate:
                errors[CONF_CLIMATE] = "no_climate_selected"
            elif others & set(climate):
                errors[CONF_CLIMATE] = "climate_in_other_room"
            else:
                key = (
                    current.key
                    if current is not None
                    else free_key(slugify(user_input[CONF_NAME]), {r.key for r in config.rooms})
                )
                room = RoomConfig(
                    key=key,
                    name=user_input[CONF_NAME],
                    climate=climate,
                    temperature=user_input.get(CONF_TEMPERATURE),
                    heating=user_input.get(CONF_HEATING),
                    color=user_input.get(CONF_COLOR),
                )
                rooms = (
                    tuple(room if r is current else r for r in config.rooms)
                    if current is not None
                    else (*config.rooms, room)
                )
                return self._save(replace(config, rooms=rooms))
        schema = probatio.Schema(
            {
                probatio.Required(CONF_NAME): TextSelector(),
                probatio.Required(CONF_CLIMATE): EntitySelector(
                    EntitySelectorConfig(domain="climate", multiple=True)
                ),
                probatio.Optional(CONF_TEMPERATURE): EntitySelector(
                    EntitySelectorConfig(
                        domain="sensor", device_class=SensorDeviceClass.TEMPERATURE
                    )
                ),
                probatio.Optional(CONF_HEATING): EntitySelector(
                    EntitySelectorConfig(domain=["binary_sensor", "input_boolean", "switch"])
                ),
                probatio.Optional(CONF_COLOR): SelectSelector(
                    SelectSelectorConfig(
                        options=list(COLOR_NAMES),
                        translation_key=CONF_COLOR,
                        mode=SelectSelectorMode.DROPDOWN,
                    )
                ),
            }
        )
        values = user_input if user_input is not None else (current.as_options() if current else {})
        return self.async_show_form(
            step_id="room",
            data_schema=self.add_suggested_values_to_schema(
                schema, {k: v for k, v in values.items() if v is not None}
            ),
            errors=errors,
        )

    async def async_step_remove_room(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Remove rooms; their schedules are kept for 30 days in case they come back."""
        config = self._config
        if not config.rooms:
            return self.async_abort(reason="no_rooms")
        if user_input is not None:
            gone = set(user_input[CONF_ROOMS])
            return self._save(
                replace(config, rooms=tuple(r for r in config.rooms if r.key not in gone))
            )
        return self.async_show_form(
            step_id="remove_room", data_schema=_choose_rooms(list(config.rooms), selected=False)
        )

    async def async_step_discover(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Add rooms for thermostats that are not in any room yet."""
        config = self._config
        configured = {e for room in config.rooms for e in room.climate}
        taken = {room.key for room in config.rooms}
        proposals = [
            replace(room, key=free_key(room.key, taken))
            for room in discover_rooms(self.hass, exclude=configured)
        ]
        if not proposals:
            return self.async_abort(reason="nothing_new")
        if user_input is not None:
            chosen = tuple(r for r in proposals if r.key in user_input[CONF_ROOMS])
            return self._save(replace(config, rooms=(*config.rooms, *chosen)))
        return self.async_show_form(
            step_id="discover", data_schema=_choose_rooms(proposals, selected=True)
        )

    async def async_step_settings(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Observation only, who may edit plans, and the outdoor sensor."""
        config = self._config
        if user_input is not None:
            return self._save(
                replace(
                    config,
                    observation_only=user_input[CONF_OBSERVATION_ONLY],
                    edit_permission=EditPermission(user_input[CONF_EDIT_PERMISSION]),
                    outdoor_temperature=user_input.get(CONF_OUTDOOR_TEMPERATURE),
                )
            )
        schema = probatio.Schema(
            {
                probatio.Required(CONF_OBSERVATION_ONLY): BooleanSelector(),
                probatio.Required(CONF_EDIT_PERMISSION): SelectSelector(
                    SelectSelectorConfig(
                        options=[p.value for p in EditPermission],
                        translation_key=CONF_EDIT_PERMISSION,
                        mode=SelectSelectorMode.LIST,
                    )
                ),
                probatio.Optional(CONF_OUTDOOR_TEMPERATURE): EntitySelector(
                    EntitySelectorConfig(
                        domain="sensor", device_class=SensorDeviceClass.TEMPERATURE
                    )
                ),
            }
        )
        values = {
            CONF_OBSERVATION_ONLY: config.observation_only,
            CONF_EDIT_PERMISSION: config.edit_permission.value,
        }
        if config.outdoor_temperature is not None:
            values[CONF_OUTDOOR_TEMPERATURE] = config.outdoor_temperature
        return self.async_show_form(
            step_id="settings", data_schema=self.add_suggested_values_to_schema(schema, values)
        )
