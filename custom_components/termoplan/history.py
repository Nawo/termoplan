"""History for the overview card, assembled on the server.

The cards get compact series instead of raw recorder states: the measured temperature
downsampled to the requested number of points, the devices' setpoint as steps, heating as
intervals, the plan that was in force (from the schedule revisions) and logged events. The plan
part also covers the future, so the card never computes past or future plans itself.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime, timedelta
from functools import partial
import math
from typing import Any, Final

from homeassistant.components.recorder import get_instance, history
from homeassistant.const import STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, State
from homeassistant.util import dt as dt_util

from .config import RoomConfig
from .hub import TermoplanHub
from .model.history import Reading, Step, intervals, lttb_with_gaps, plan_history, steps, union
from .model.temps import to_tenths

HEATING_ACTION: Final = "heating"
_EDGE: Final = timedelta(microseconds=1)
#: Event types that matter on a timeline (not, for example, every would_command).
TIMELINE_EVENTS: Final = frozenset(
    {
        "manual_change",
        "override_ended",
        "schedule_changed",
        "control_changed",
        "command",
        "command_failed",
    }
)


async def async_history(
    hass: HomeAssistant,
    hub: TermoplanHub,
    rooms: Sequence[RoomConfig],
    *,
    start: datetime,
    end: datetime,
    measured_points: int,
) -> dict[str, Any]:
    """Build the history response for ``rooms`` over [start, end)."""
    now = dt_util.utcnow()
    recorded_until = min(end, now)
    entity_ids = sorted(
        {
            entity_id
            for room in rooms
            for entity_id in (*room.climate, room.temperature, room.heating)
            if entity_id is not None
        }
        | ({hub.config.outdoor_temperature} if hub.config.outdoor_temperature else set())
    )
    recorded: dict[str, list[State]] = {}
    if start < recorded_until and entity_ids:
        raw = await get_instance(hass).async_add_executor_job(
            partial(
                history.get_significant_states,
                hass,
                # The recorder excludes both ends of the range; widen it so that states exactly at
                # the start or at "now" are included.
                start - _EDGE,
                recorded_until + _EDGE,
                entity_ids,
                None,
                include_start_time_state=True,
                significant_changes_only=False,
            )
        )
        recorded = {k: [s for s in v if isinstance(s, State)] for k, v in raw.items()}

    span = (_ms(start), _ms(recorded_until))
    result: dict[str, Any] = {
        "start": _ms(start),
        "end": _ms(end),
        "now": _ms(now),
        "rooms": {
            room.key: _room(
                hub,
                room,
                recorded=recorded,
                span=span,
                start=start,
                end=end,
                measured_points=measured_points,
            )
            for room in rooms
        },
        "outdoor": None,
    }
    outdoor = hub.config.outdoor_temperature
    if outdoor is not None and measured_points > 0:
        result["outdoor"] = _downsample(
            _numbers(recorded.get(outdoor, []), _state_number, span), measured_points
        )
    return result


def _room(
    hub: TermoplanHub,
    room: RoomConfig,
    *,
    recorded: dict[str, list[State]],
    span: tuple[int, int],
    start: datetime,
    end: datetime,
    measured_points: int,
) -> dict[str, Any]:
    first_climate = recorded.get(room.climate[0], [])
    if room.temperature is not None:
        measured = _numbers(recorded.get(room.temperature, []), _state_number, span)
    else:
        measured = _numbers(first_climate, partial(_attribute, "current_temperature"), span)
    setpoint: list[Step] = steps(
        (max(_ms(s.last_updated), span[0]), _setpoint(s)) for s in first_climate
    )
    if room.heating is not None:
        heating = intervals(
            ((_ms(s.last_updated), s.state == STATE_ON) for s in recorded.get(room.heating, [])),
            *span,
        )
    else:
        heating = union(
            intervals(
                (
                    (_ms(s.last_updated), s.attributes.get("hvac_action") == HEATING_ACTION)
                    for s in recorded.get(entity_id, [])
                ),
                *span,
            )
            for entity_id in room.climate
        )
    revisions = [(r.valid_from, r.week) for r in hub.schedules.revisions(room.key)]
    events = [
        e.as_dict()
        for e in reversed(hub.runtime.events(room=room.key, limit=5000))
        if e.type.value in TIMELINE_EVENTS and start <= e.at < end
    ]
    return {
        "measured": _downsample(measured, measured_points) if measured_points > 0 else [],
        "setpoint": [list(s) for s in setpoint],
        "heating": [list(i) for i in heating],
        "plan": [list(p) for p in plan_history(revisions, start, end, hub.time_zone)],
        "events": events,
    }


def _numbers(
    states: list[State], read: Callable[[State], int | None], span: tuple[int, int]
) -> list[Reading]:
    """Readings in time order; ``None`` where the state is unavailable or not a number.

    Home Assistant records a state only when it changes, so a value holds until the next one.
    """
    return [(max(_ms(state.last_updated), span[0]), read(state)) for state in states]


def _downsample(readings: list[Reading], points: int) -> list[list[int | None]]:
    return [list(r) for r in lttb_with_gaps(readings, max(points, 3))]


def _state_number(state: State) -> int | None:
    if state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return None
    try:
        value = float(state.state)
    except ValueError:
        return None
    return to_tenths(value) if math.isfinite(value) else None


def _attribute(name: str, state: State) -> int | None:
    if state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return None
    value = state.attributes.get(name)
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return to_tenths(value)


def _setpoint(state: State) -> int | None:
    return _attribute("temperature", state)


def _ms(at: datetime) -> int:
    return round(at.timestamp() * 1000)
