"""One room: what the plan says now, when it changes next, and what happens on its devices.

This version only observes. It contains no code that sends commands to devices; where control
will act, it records a ``would_command`` event instead.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
import math
from typing import TYPE_CHECKING, Any

from homeassistant.const import ATTR_TEMPERATURE, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, State, callback
from homeassistant.helpers.event import (
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.util import dt as dt_util

from .config import RoomConfig
from .const import EventType
from .model.schedule import dump_week
from .model.temps import to_tenths
from .model.timeline import Transition, next_transition, planned_value
from .storage import Override

if TYPE_CHECKING:
    from .hub import TermoplanHub


class RefreshReason(StrEnum):
    """Why the planned value was recomputed; recorded with ``would_command``."""

    STARTUP = "startup"
    TRANSITION = "transition"
    SCHEDULE_CHANGED = "schedule_changed"
    TIME_ZONE = "time_zone"
    PERIODIC = "periodic"


class OverrideEnd(StrEnum):
    """Why a manual override ended."""

    PLAN_CHANGED = "plan_changed"
    BACK_TO_PLAN = "back_to_plan"
    NO_SCHEDULE = "no_schedule"


@dataclass(frozen=True, slots=True)
class RoomState:
    """What the cards and entities show for a room."""

    planned: int | None
    next: Transition | None
    override: Override | None


def setpoint_tenths(state: State | None) -> int | None:
    """Return a climate entity's target temperature in tenths, if it reports a usable one."""
    if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return None
    value = state.attributes.get(ATTR_TEMPERATURE)
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return to_tenths(value)


class RoomEngine:
    """Keeps the planned value of one room current and watches its climate entities."""

    def __init__(self, hass: HomeAssistant, hub: TermoplanHub, config: RoomConfig) -> None:
        """Create the engine; ``async_start`` begins tracking."""
        self.hass = hass
        self.hub = hub
        self.config = config
        self.state = RoomState(None, None, None)
        self._cancel_timer: Callable[[], None] | None = None
        self._unsubscribe: list[Callable[[], None]] = []

    @callback
    def async_start(self) -> None:
        """Compute the plan, schedule the next change and watch the room's devices."""
        self._unsubscribe.append(
            async_track_state_change_event(
                self.hass, list(self.config.climate), self._async_climate_changed
            )
        )
        self.async_refresh(RefreshReason.STARTUP)

    @callback
    def async_stop(self) -> None:
        """Cancel the timer and all listeners."""
        self._cancel()
        while self._unsubscribe:
            self._unsubscribe.pop()()

    @callback
    def async_refresh(self, reason: RefreshReason) -> None:
        """Recompute the planned value and the next change, then reschedule the timer."""
        now = dt_util.utcnow()
        key = self.config.key
        revision = self.hub.schedules.current(key)
        previous = self.state.planned
        expected = self.state.next
        if reason is RefreshReason.PERIODIC and expected is not None and expected.at <= now:
            # The periodic check and the transition timer can fire together; name the cause.
            reason = RefreshReason.TRANSITION
        override = self.hub.runtime.override(key)
        if revision is None:
            planned, upcoming = None, None
            if override is not None:
                self._end_override(OverrideEnd.NO_SCHEDULE, now)
        else:
            tz = self.hub.time_zone
            planned = planned_value(revision.week, now, tz)
            upcoming = next_transition(revision.week, now, tz)
            if override is not None:
                ending = next_transition(revision.week, override.since, tz)
                if ending is not None and ending.at <= now:
                    self._end_override(OverrideEnd.PLAN_CHANGED, now)

        self._cancel()
        if upcoming is not None:
            self._cancel_timer = async_track_point_in_utc_time(
                self.hass, self._async_transition, upcoming.at
            )
        self.state = RoomState(planned, upcoming, self.hub.runtime.override(key))

        if planned is not None and (planned != previous or reason is RefreshReason.STARTUP):
            self._record_would_command(planned, reason, now)
        self.hub.async_room_updated(key)

    @callback
    def _async_transition(self, _now: datetime) -> None:
        self._cancel_timer = None
        self.async_refresh(RefreshReason.TRANSITION)

    @callback
    def _async_climate_changed(self, event: Event[EventStateChangedData]) -> None:
        """Record setpoint changes made outside Termoplan and track manual overrides.

        Termoplan sends no commands in this version, so every change has an outside source: a
        person at the device or in the UI, an automation, or the device's own program.
        """
        old = setpoint_tenths(event.data["old_state"])
        new = setpoint_tenths(event.data["new_state"])
        if old is None or new is None or old == new:
            return
        now = dt_util.utcnow()
        key = self.config.key
        self.hub.async_log_event(
            EventType.MANUAL_CHANGE,
            key,
            {
                "entity_id": event.data["entity_id"],
                "old": old,
                "new": new,
                "user_id": event.context.user_id,
            },
            now,
        )
        planned = self.state.planned
        if planned is None:
            return
        if new != planned:
            self.hub.runtime.set_override(key, Override(now, event.data["entity_id"], new))
        elif self.hub.runtime.override(key) is not None:
            self._end_override(OverrideEnd.BACK_TO_PLAN, now)
        self.state = RoomState(planned, self.state.next, self.hub.runtime.override(key))
        self.hub.async_room_updated(key)

    def _record_would_command(self, planned: int, reason: RefreshReason, now: datetime) -> None:
        override = self.hub.runtime.override(self.config.key)
        self.hub.async_log_event(
            EventType.WOULD_COMMAND,
            self.config.key,
            {
                "reason": reason.value,
                "tenths": planned,
                "control": self.hub.runtime.control(self.config.key),
                "override": override is not None,
                "devices": {
                    entity_id: setpoint_tenths(self.hass.states.get(entity_id))
                    for entity_id in self.config.climate
                },
            },
            now,
        )

    def _end_override(self, reason: OverrideEnd, now: datetime) -> None:
        self.hub.runtime.set_override(self.config.key, None)
        self.hub.async_log_event(
            EventType.OVERRIDE_ENDED, self.config.key, {"reason": reason.value}, now
        )

    def _cancel(self) -> None:
        if self._cancel_timer is not None:
            self._cancel_timer()
            self._cancel_timer = None

    def as_dict(self) -> dict[str, Any]:
        """Serialise the room state for the WebSocket API and diagnostics."""
        key = self.config.key
        revision = self.hub.schedules.current(key)
        override = self.state.override
        return {
            "key": key,
            "schedule": None
            if revision is None
            else {"rev": revision.rev, "week": dump_week(revision.week)},
            "planned": self.state.planned,
            "next": None
            if self.state.next is None
            else {"at": self.state.next.at.isoformat(), "tenths": self.state.next.tenths},
            "control": self.hub.runtime.control(key),
            "override": None
            if override is None
            else {
                "since": override.since.isoformat(),
                "entity_id": override.entity_id,
                "tenths": override.tenths,
            },
        }
