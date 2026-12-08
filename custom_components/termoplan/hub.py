"""State shared by the integration, its entities and the WebSocket API.

The hub lives from ``async_setup`` until Home Assistant stops, across reloads of the config
entry, so WebSocket subscriptions and pending store writes survive a change of the options.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from homeassistant.auth.models import User
from homeassistant.const import EVENT_CORE_CONFIG_UPDATE, UnitOfTemperature
from homeassistant.core import Event as HassEvent, HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from .config import TermoplanConfig
from .const import (
    API_VERSION,
    DOMAIN,
    REFRESH_INTERVAL,
    SIGNAL_ROOM_UPDATED,
    STARTUP_GRACE,
    EditPermission,
    EventType,
)
from .model.schedule import Week
from .room import RefreshReason, RoomEngine
from .storage import Event, Revision, RuntimeStore, ScheduleStore

DATA_HUB: HassKey[TermoplanHub] = HassKey(DOMAIN)

type HubListener = Callable[[dict[str, Any]], None]

ISSUE_UNIT_MISMATCH = "unit_mismatch"
ISSUE_CONTROL_NOT_AVAILABLE = "control_not_available"
ISSUE_ENTITY_MISSING = "entity_missing"


class TermoplanHub:
    """Configuration, stores, room engines and listeners."""

    def __init__(
        self,
        hass: HomeAssistant,
        config: TermoplanConfig,
        schedules: ScheduleStore,
        runtime: RuntimeStore,
        version: str,
    ) -> None:
        """Create the hub; rooms start when the config entry is set up."""
        self.hass = hass
        self.version = version
        self.config = config
        self.schedules = schedules
        self.runtime = runtime
        self.time_zone = ZoneInfo(hass.config.time_zone)
        self.rooms: dict[str, RoomEngine] = {}
        self._listeners: set[HubListener] = set()
        self._unsubscribe: list[Callable[[], None]] = []
        self._missing_issues: set[str] = set()
        self._configured = False

    @callback
    def async_start(self) -> None:
        """Start one engine per configured room."""
        self.schedules.sync_rooms({room.key for room in self.config.rooms}, dt_util.utcnow())
        self.rooms = {room.key: RoomEngine(self.hass, self, room) for room in self.config.rooms}
        for room in self.rooms.values():
            room.async_start()
        self._unsubscribe = [
            self.hass.bus.async_listen(EVENT_CORE_CONFIG_UPDATE, self._async_core_config_updated),
            async_track_time_interval(self.hass, self._async_periodic, REFRESH_INTERVAL),
            async_call_later(self.hass, STARTUP_GRACE, self._async_check_entities),
        ]
        self._notify({"type": "config", **self.snapshot()})

    @callback
    def async_stop(self) -> None:
        """Stop all engines and timers (config entry unload)."""
        for room in self.rooms.values():
            room.async_stop()
        self.rooms = {}
        while self._unsubscribe:
            self._unsubscribe.pop()()

    @callback
    def async_update_config(self, config: TermoplanConfig) -> None:
        """Adopt the entry's configuration; a change after the first one is logged."""
        changed = self._configured and config != self.config
        self.config = config
        self._configured = True
        self.async_check_static_issues()
        if changed:
            self.async_log_event(EventType.CONFIG_RELOADED, None, {}, dt_util.utcnow())

    @callback
    def async_check_static_issues(self) -> None:
        """Raise repairs for settings this version cannot honour."""
        if self.hass.config.units.temperature_unit != UnitOfTemperature.CELSIUS:
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                ISSUE_UNIT_MISMATCH,
                is_fixable=False,
                severity=ir.IssueSeverity.WARNING,
                translation_key=ISSUE_UNIT_MISMATCH,
            )
        else:
            ir.async_delete_issue(self.hass, DOMAIN, ISSUE_UNIT_MISMATCH)
        if not self.config.observation_only:
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                ISSUE_CONTROL_NOT_AVAILABLE,
                is_fixable=False,
                severity=ir.IssueSeverity.WARNING,
                translation_key=ISSUE_CONTROL_NOT_AVAILABLE,
            )
        else:
            ir.async_delete_issue(self.hass, DOMAIN, ISSUE_CONTROL_NOT_AVAILABLE)

    def can_edit(self, user: User) -> bool:
        """Return whether ``user`` may change schedules."""
        return self.config.edit_permission is EditPermission.ALL_USERS or user.is_admin

    @callback
    def async_set_schedule(
        self, room: str, week: Week, *, base_rev: int, user_id: str | None
    ) -> Revision:
        """Save a schedule and apply it.

        Raises:
            KeyError: The room is not configured.
            RevisionConflictError: ``base_rev`` is not the current revision.
        """
        engine = self.rooms[room]
        now = dt_util.utcnow()
        previous = self.schedules.current(room)
        revision = self.schedules.save(room, week, base_rev=base_rev, user_id=user_id, now=now)
        # Autosave while editing replaces the revision of the same burst (same valid_from); one
        # event per editing burst keeps the log readable.
        if previous is None or revision.valid_from != previous.valid_from:
            self.async_log_event(
                EventType.SCHEDULE_CHANGED, room, {"rev": revision.rev, "user_id": user_id}, now
            )
        engine.async_refresh(RefreshReason.SCHEDULE_CHANGED)
        return revision

    @callback
    def async_set_control(self, room: str, *, enabled: bool, user_id: str | None) -> None:
        """Switch control of a room on or off (it has no effect while observing only)."""
        self.runtime.set_control(room, enabled=enabled)
        self.async_log_event(
            EventType.CONTROL_CHANGED,
            room,
            {"enabled": enabled, "user_id": user_id},
            dt_util.utcnow(),
        )
        self.async_room_updated(room)

    @callback
    def async_log_event(
        self, event_type: EventType, room: str | None, data: dict[str, Any], now: datetime
    ) -> Event:
        """Record an event and push it to subscribers."""
        event = self.runtime.add_event(event_type, room, data, now)
        self._notify({"type": "event", "event": event.as_dict()})
        return event

    @callback
    def async_room_updated(self, room: str) -> None:
        """Tell entities and subscribers that a room changed."""
        async_dispatcher_send(self.hass, SIGNAL_ROOM_UPDATED.format(room))
        if (engine := self.rooms.get(room)) is not None:
            self._notify({"type": "room", "room": engine.as_dict()})

    @callback
    def async_subscribe(self, listener: HubListener) -> Callable[[], None]:
        """Receive every update until the returned function is called."""
        self._listeners.add(listener)
        return lambda: self._listeners.discard(listener)

    def config_dict(self) -> dict[str, Any]:
        """Describe the configuration for the cards."""
        config = self.config
        return {
            "api_version": API_VERSION,
            "observation_only": config.observation_only,
            "edit_permission": config.edit_permission.value,
            "time_zone": self.time_zone.key,
            "outdoor_temperature": config.outdoor_temperature,
            "rooms": [
                {
                    "key": room.key,
                    "name": room.name,
                    "color": room.color,
                    "climate": list(room.climate),
                    "temperature": room.temperature,
                    "heating": room.heating,
                }
                for room in config.rooms
            ],
        }

    def snapshot(self) -> dict[str, Any]:
        """Return the configuration and the state of every room."""
        return {
            "config": self.config_dict(),
            "rooms": {key: engine.as_dict() for key, engine in self.rooms.items()},
        }

    def _notify(self, message: dict[str, Any]) -> None:
        for listener in list(self._listeners):
            listener(message)

    @callback
    def _async_core_config_updated(self, _event: HassEvent[Any]) -> None:
        time_zone = ZoneInfo(self.hass.config.time_zone)
        if time_zone == self.time_zone:
            return
        self.time_zone = time_zone
        for room in self.rooms.values():
            room.async_refresh(RefreshReason.TIME_ZONE)
        self._notify({"type": "config", **self.snapshot()})

    @callback
    def _async_periodic(self, _now: datetime) -> None:
        # Timers survive normal operation, but a clock jump or a missed callback must not leave
        # a room on a stale plan for long.
        for room in self.rooms.values():
            room.async_refresh(RefreshReason.PERIODIC)
        self._async_check_entities(_now)

    @callback
    def _async_check_entities(self, _now: datetime) -> None:
        """Raise a repair for each room that refers to entities Home Assistant does not have."""
        current: set[str] = set()
        for room in self.config.rooms:
            referenced = [*room.climate, room.temperature, room.heating]
            missing = [e for e in referenced if e is not None and self.hass.states.get(e) is None]
            issue_id = f"{ISSUE_ENTITY_MISSING}_{room.key}"
            if missing:
                current.add(issue_id)
                ir.async_create_issue(
                    self.hass,
                    DOMAIN,
                    issue_id,
                    is_fixable=False,
                    severity=ir.IssueSeverity.ERROR,
                    translation_key=ISSUE_ENTITY_MISSING,
                    translation_placeholders={"room": room.name, "entities": ", ".join(missing)},
                )
        for issue_id in self._missing_issues - current:
            ir.async_delete_issue(self.hass, DOMAIN, issue_id)
        self._missing_issues = current
