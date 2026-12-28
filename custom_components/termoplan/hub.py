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
from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.const import EVENT_CORE_CONFIG_UPDATE, UnitOfTemperature
from homeassistant.core import Event as HassEvent, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er, issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.helpers.start import async_at_started
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from .actuator import Actuator, Outcome
from .config import RoomConfig, TermoplanConfig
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
ISSUE_ENTITY_MISSING = "entity_missing"
ISSUE_COMMAND_FAILED = "command_failed"


async def async_resolve_time_zone(hass: HomeAssistant) -> ZoneInfo | None:
    """The configured time zone, read without blocking the event loop.

    `ZoneInfo(...)` reads the tz database from disk when the zone is not cached yet; Home
    Assistant's helper does that in the executor. None for a zone it cannot load.
    """
    return await dt_util.async_get_time_zone(hass.config.time_zone)


class TermoplanHub:
    """Configuration, stores, room engines and listeners."""

    def __init__(
        self,
        hass: HomeAssistant,
        config: TermoplanConfig,
        schedules: ScheduleStore,
        runtime: RuntimeStore,
        *,
        version: str,
        time_zone: ZoneInfo,
    ) -> None:
        """Create the hub; rooms start when the config entry is set up."""
        self.hass = hass
        self.version = version
        self.config = config
        self.schedules = schedules
        self.runtime = runtime
        self.time_zone = time_zone
        self.rooms: dict[str, RoomEngine] = {}
        # Per climate entity, kept across reloads (limits, holds, the last command).
        self.actuators: dict[str, Actuator] = {}
        self._listeners: set[HubListener] = set()
        self._unsubscribe: list[Callable[[], None]] = []
        self._missing_issues: set[str] = set()
        self._command_issues: set[str] = set()
        self._configured = False
        # Commands wait until Home Assistant has started and devices had time to report.
        self.armed = False

    @property
    def commands_allowed(self) -> bool:
        """Whether any command may be sent; each room also needs its control switch on."""
        return (
            not self.config.observation_only
            and self.armed
            and self.hass.config.units.temperature_unit == UnitOfTemperature.CELSIUS
        )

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
        if not self.armed:
            self._unsubscribe.append(async_at_started(self.hass, self._async_started))
        self._notify({"type": "config", **self.snapshot()})

    @callback
    def async_stop(self) -> None:
        """Stop all engines and timers (config entry unload)."""
        for room in self.rooms.values():
            room.async_stop()
        self.rooms = {}
        while self._unsubscribe:
            self._unsubscribe.pop()()
        # Engines start afresh after a reload and raise the repair again if the device still fails.
        while self._command_issues:
            ir.async_delete_issue(self.hass, DOMAIN, self._command_issues.pop())

    @callback
    def _async_started(self, _hass: HomeAssistant) -> None:
        self._unsubscribe.append(async_call_later(self.hass, STARTUP_GRACE, self._async_arm))

    @callback
    def _async_arm(self, _now: datetime) -> None:
        self.armed = True
        for room in self.rooms.values():
            room.async_reconcile(RefreshReason.STARTUP)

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

    def actuator(self, entity_id: str) -> Actuator:
        """The actuator of a climate entity, created on first use."""
        if entity_id not in self.actuators:
            self.actuators[entity_id] = Actuator(self.hass, entity_id)
        return self.actuators[entity_id]

    def can_edit(self, user: User) -> bool:
        """Return whether ``user`` may change schedules."""
        return self.config.edit_permission is EditPermission.ALL_USERS or user.is_admin

    def can_control(self, user: User, room: str) -> bool:
        """Return whether ``user`` may switch a room's control from the cards.

        Both rules apply: the one for editing plans, and Home Assistant's permission to control
        the room's Control switch entity, so the cards never allow more than the entity does.
        """
        entity_id = er.async_get(self.hass).async_get_entity_id("switch", DOMAIN, f"{room}_control")
        return (
            self.can_edit(user)
            and entity_id is not None
            and user.permissions.check_entity(entity_id, POLICY_CONTROL)
        )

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
        """Switch control of a room on or off (no effect while observation only is on).

        Switching to the state the room already has changes and logs nothing.

        Raises:
            KeyError: The room is not configured.
        """
        engine = self.rooms[room]
        if self.runtime.control(room) == enabled:
            return
        self.runtime.set_control(room, enabled=enabled)
        self.async_log_event(
            EventType.CONTROL_CHANGED,
            room,
            {"enabled": enabled, "user_id": user_id},
            dt_util.utcnow(),
        )
        engine.async_reconcile(RefreshReason.CONTROL)
        self.async_room_updated(room)

    @callback
    def async_resume(self, room: str) -> None:
        """End a room's manual override and return its devices to the plan.

        Raises:
            KeyError: The room is not configured.
        """
        self.rooms[room].async_resume()

    @callback
    def async_command_failed(self, room: RoomConfig, entity_id: str, outcome: Outcome) -> None:
        """Raise a repair for a device that does not take its setpoint."""
        issue_id = f"{ISSUE_COMMAND_FAILED}_{entity_id}"
        self._command_issues.add(issue_id)
        ir.async_create_issue(
            self.hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key=f"{ISSUE_COMMAND_FAILED}_{outcome.value}",
            translation_placeholders={"room": room.name, "entity": entity_id},
        )

    @callback
    def async_command_succeeded(self, entity_id: str) -> None:
        """Drop the repair of a device that took its setpoint."""
        issue_id = f"{ISSUE_COMMAND_FAILED}_{entity_id}"
        if issue_id in self._command_issues:
            self._command_issues.discard(issue_id)
            ir.async_delete_issue(self.hass, DOMAIN, issue_id)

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

    async def _async_core_config_updated(self, _event: HassEvent[Any]) -> None:
        # The unit system decides whether commands may go out at all, so re-check it first.
        self.async_check_static_issues()
        time_zone = await async_resolve_time_zone(self.hass)
        if time_zone is None or time_zone == self.time_zone:
            # A zone that cannot be loaded keeps the last good one; core rejects such zones.
            for room in self.rooms.values():
                room.async_reconcile(RefreshReason.CONFIG)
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
