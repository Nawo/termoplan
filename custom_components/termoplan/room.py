"""One room: what the plan says now, when it changes next, and what happens on its devices.

Commands go out only when the global ``observation_only`` option is off, the room's control
switch is on, Home Assistant has settled after starting and no manual override is active
(ADR 0007). Otherwise the room records ``would_command`` where it would have acted.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any

from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers.event import (
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.util import dt as dt_util

from .actuator import Outcome, available, read_device, setpoint_tenths
from .config import RoomConfig
from .const import EventType
from .model.control import Change, Command, device_target, matches
from .model.schedule import dump_week
from .model.timeline import Transition, next_transition, planned_value
from .storage import Override

if TYPE_CHECKING:
    from .hub import TermoplanHub


class RefreshReason(StrEnum):
    """Why the room was looked at again; recorded with ``would_command`` and ``command``."""

    STARTUP = "startup"
    TRANSITION = "transition"
    SCHEDULE_CHANGED = "schedule_changed"
    TIME_ZONE = "time_zone"
    PERIODIC = "periodic"
    CONTROL = "control"
    RESUMED = "resumed"
    OVERRIDE = "override"
    DEVICE = "device"
    CONFIG = "config"


class OverrideEnd(StrEnum):
    """Why a manual override ended."""

    PLAN_CHANGED = "plan_changed"
    BACK_TO_PLAN = "back_to_plan"
    NO_SCHEDULE = "no_schedule"
    RESUMED = "resumed"


@dataclass(frozen=True, slots=True)
class RoomState:
    """What the cards and entities show for a room."""

    planned: int | None
    next: Transition | None
    override: Override | None


class RoomEngine:
    """Keeps the planned value of one room current and watches its climate entities."""

    def __init__(self, hass: HomeAssistant, hub: TermoplanHub, config: RoomConfig) -> None:
        """Create the engine; ``async_start`` begins tracking."""
        self.hass = hass
        self.hub = hub
        self.config = config
        self.state = RoomState(None, None, None)
        self.actuators = {entity_id: hub.actuator(entity_id) for entity_id in config.climate}
        for actuator in self.actuators.values():
            actuator.bind(
                on_sent=self._command_sent,
                on_outcome=self._command_outcome,
                allowed=self._may_command,
            )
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
        """Cancel the timer, all listeners and commands under way."""
        self._cancel()
        while self._unsubscribe:
            self._unsubscribe.pop()()
        for actuator in self.actuators.values():
            actuator.async_stop()

    @property
    def commands_allowed(self) -> bool:
        """Whether Termoplan may command this room's devices, overrides aside."""
        return self.hub.commands_allowed and self.hub.runtime.control(self.config.key)

    @property
    def controlled(self) -> bool:
        """Whether the options let Termoplan control this room once Home Assistant settles."""
        return not self.hub.config.observation_only and self.hub.runtime.control(self.config.key)

    def _may_command(self) -> bool:
        return self.commands_allowed and self.hub.runtime.override(self.config.key) is None

    @callback
    def async_reconcile(self, reason: RefreshReason) -> None:
        """Give every device its target: the planned value, or none while Termoplan stands by."""
        override = self.hub.runtime.override(self.config.key)
        target = self.state.planned if self.commands_allowed and override is None else None
        for actuator in self.actuators.values():
            actuator.async_set_target(target, reason)

    @callback
    def async_resume(self) -> None:
        """End a manual override now and return the devices to the plan."""
        if self.hub.runtime.override(self.config.key) is None:
            return
        self._end_override(OverrideEnd.RESUMED, dt_util.utcnow())
        self.state = RoomState(self.state.planned, self.state.next, None)
        # Asked for by a person: the limit on repeated commands of one target starts afresh.
        for actuator in self.actuators.values():
            actuator.async_forget_repeats()
        self.async_reconcile(RefreshReason.RESUMED)
        self.hub.async_room_updated(self.config.key)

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

        if (
            planned is not None
            and (planned != previous or reason is RefreshReason.STARTUP)
            and not self.commands_allowed
        ):
            self._record_would_command(planned, reason, now)
        self.async_reconcile(reason)
        self.hub.async_room_updated(key)

    @callback
    def _async_transition(self, _now: datetime) -> None:
        self._cancel_timer = None
        self.async_refresh(RefreshReason.TRANSITION)

    @callback
    def _async_climate_changed(self, event: Event[EventStateChangedData]) -> None:
        """Confirm commands, tell Termoplan's own changes from manual ones, track overrides."""
        entity_id = event.data["entity_id"]
        actuator = self.actuators[entity_id]
        old_state, new_state = event.data["old_state"], event.data["new_state"]
        actuator.async_state_changed()
        if available(new_state) and not available(old_state):
            actuator.async_device_returned()
        old = setpoint_tenths(old_state)
        new = setpoint_tenths(new_state)
        if old is None or new is None or old == new:
            # Back from unavailable, or a mode change: bring the device to the plan if needed.
            actuator.async_check(RefreshReason.DEVICE)
            return
        device = read_device(new_state)
        if actuator.classify(new, event.context, device.step_tenths) is not Change.MANUAL:
            return
        now = dt_util.utcnow()
        key = self.config.key
        self.hub.async_log_event(
            EventType.MANUAL_CHANGE,
            key,
            {"entity_id": entity_id, "old": old, "new": new, "user_id": event.context.user_id},
            now,
        )
        planned = self.state.planned
        if planned is None:
            return
        if not self.hub.armed and event.context.user_id is None and self.controlled:
            # Right after a restart devices settle (a restored state, then their real report);
            # that is no one's decision, and the plan is applied once Home Assistant settled.
            return
        if not matches(new, device_target(planned, device), device.step_tenths):
            self.hub.runtime.set_override(key, Override(now, entity_id, new))
        elif self.hub.runtime.override(key) is not None and self._all_at_plan(planned):
            # Every device of the room must be back: one valve returning (for example after its
            # own open-window function) must not undo a change made on another.
            self._end_override(OverrideEnd.BACK_TO_PLAN, now)
        self.state = RoomState(planned, self.state.next, self.hub.runtime.override(key))
        self.async_reconcile(RefreshReason.OVERRIDE)
        self.hub.async_room_updated(key)

    def _all_at_plan(self, planned: int) -> bool:
        for entity_id in self.config.climate:
            device = read_device(self.hass.states.get(entity_id))
            if (
                device.available
                and device.setpoint is not None
                and not matches(device.setpoint, device_target(planned, device), device.step_tenths)
            ):
                return False
        return True

    def _command_sent(
        self, entity_id: str, command: Command, previous: int | None, reason: str
    ) -> None:
        self.hub.async_log_event(
            EventType.COMMAND,
            self.config.key,
            {
                "entity_id": entity_id,
                "tenths": command.tenths,
                "hvac_mode": command.hvac_mode,
                "previous": previous,
                "reason": reason,
            },
            dt_util.utcnow(),
        )

    def _command_outcome(self, entity_id: str, outcome: Outcome, failures: int) -> None:
        if outcome is Outcome.CONFIRMED:
            self.hub.async_command_succeeded(entity_id)
            return
        actuator = self.actuators[entity_id]
        # Repeated failures of the same target keep the repair but are logged once.
        if failures == 1:
            self.hub.async_log_event(
                EventType.COMMAND_FAILED,
                self.config.key,
                {
                    "entity_id": entity_id,
                    "tenths": actuator.target,
                    "reason": outcome.value,
                    "error": actuator.stats.last_error,
                },
                dt_util.utcnow(),
            )
        self.hub.async_command_failed(self.config, entity_id, outcome)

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
