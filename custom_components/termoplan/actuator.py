"""Bringing one climate entity to the room's plan: settle, send, confirm, retry, give up.

Decisions are made by ``model.control``; this module reads the entity's state, calls
``climate.set_temperature`` and keeps the bookkeeping (ADR 0007).
"""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
import logging
import math
from typing import Any

from homeassistant.components.climate import (
    ATTR_HVAC_MODE,
    ATTR_HVAC_MODES,
    ATTR_MAX_TEMP,
    ATTR_MIN_TEMP,
    ATTR_TARGET_TEMP_STEP,
    DOMAIN as CLIMATE_DOMAIN,
    SERVICE_SET_TEMPERATURE,
    ClimateEntityFeature,
)
from homeassistant.const import (
    ATTR_ENTITY_ID,
    ATTR_SUPPORTED_FEATURES,
    ATTR_TEMPERATURE,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import CALLBACK_TYPE, Context, HomeAssistant, State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util
import probatio

from .const import (
    COMMAND_HOLD,
    COMMAND_LIMIT,
    COMMAND_LIMIT_WINDOW,
    COMMAND_REPEATS,
    COMMAND_SETTLE,
    COMMAND_TIMEOUT,
    COMMAND_VERIFY,
)
from .model.control import (
    DEFAULT_STEP_TENTHS,
    Change,
    Command,
    Device,
    Sent,
    Skip,
    classify_change,
    plan_command,
)
from .model.temps import from_tenths, to_tenths

_LOGGER = logging.getLogger(__name__)
LATENCIES_KEPT = 20


class Outcome(StrEnum):
    """How bringing a device to its target ended."""

    CONFIRMED = "confirmed"
    FAILED = "failed"
    LIMITED = "limited"


type SentCallback = Callable[[str, Command, int | None, str], None]
type OutcomeCallback = Callable[[str, Outcome, int], None]


@dataclass(slots=True)
class Stats:
    """What diagnostics show about a device's reactions to commands."""

    sent: int = 0
    confirmed: int = 0
    failed: int = 0
    latencies: deque[float] = field(default_factory=lambda: deque(maxlen=LATENCIES_KEPT))
    last_error: str | None = None
    last_skip: Skip | None = None


def _tenths(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return to_tenths(value)


def available(state: State | None) -> bool:
    """Return whether a state comes from a device Home Assistant can reach."""
    return state is not None and state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)


def setpoint_tenths(state: State | None) -> int | None:
    """Return a climate entity's target temperature in tenths, if it reports a usable one."""
    if state is None or not available(state):
        return None
    return _tenths(state.attributes.get(ATTR_TEMPERATURE))


def read_device(state: State | None) -> Device:
    """Describe a climate entity's state for ``model.control``."""
    if state is None or not available(state):
        return Device(
            available=False,
            hvac_mode=None,
            hvac_modes=frozenset(),
            setpoint=None,
            min_tenths=None,
            max_tenths=None,
            step_tenths=DEFAULT_STEP_TENTHS,
            supports_target=False,
        )
    attributes = state.attributes
    modes = attributes.get(ATTR_HVAC_MODES)
    step = _tenths(attributes.get(ATTR_TARGET_TEMP_STEP))
    features = attributes.get(ATTR_SUPPORTED_FEATURES)
    return Device(
        available=True,
        hvac_mode=state.state,
        hvac_modes=frozenset(m for m in modes if isinstance(m, str))
        if isinstance(modes, list | tuple)
        else frozenset(),
        setpoint=setpoint_tenths(state),
        min_tenths=_tenths(attributes.get(ATTR_MIN_TEMP)),
        max_tenths=_tenths(attributes.get(ATTR_MAX_TEMP)),
        step_tenths=step if step is not None and step > 0 else DEFAULT_STEP_TENTHS,
        supports_target=isinstance(features, int)
        and bool(features & ClimateEntityFeature.TARGET_TEMPERATURE),
    )


class Actuator:
    """Keeps one climate entity at its target, the room's planned value.

    A new target waits ``COMMAND_SETTLE`` and is sent only if the device differs. Each attempt is
    checked after the matching ``COMMAND_VERIFY`` delay: the device must still hold the value
    then, so a device that shows the value and falls back does not count as confirmed. After the
    last attempt, or after ``COMMAND_REPEATS`` fresh sends of one target within
    ``COMMAND_LIMIT_WINDOW``, Termoplan gives up for ``COMMAND_HOLD`` (a device coming back
    lifts that at most once per hold). ``COMMAND_LIMIT`` caps all commands per window.

    Actuators live in the hub and outlive reloads of the entry, so limits, holds and the memory
    of the last command survive a change of the options.
    """

    def __init__(self, hass: HomeAssistant, entity_id: str) -> None:
        """Create an idle actuator; ``bind`` connects it to a room, ``async_set_target`` starts."""
        self.hass = hass
        self.entity_id = entity_id
        self.stats = Stats()
        self._on_sent: SentCallback = _ignore_sent
        self._on_outcome: OutcomeCallback = _ignore_outcome
        self._allowed: Callable[[], bool] = _never
        # ``_target`` is remembered while inactive, so re-activating the same target (after an
        # override or a reload) keeps the attempts, the hold and the repeat count.
        self._active = False
        self._known = False
        self._target = 0
        self._reason = ""
        self._attempt = 0
        self._failures = 0
        self._sent: Sent | None = None
        self._first_sent_at = dt_util.utcnow()
        self._reached_at: datetime | None = None
        self._context_id: str | None = None
        self._timer: CALLBACK_TYPE | None = None
        self._verifying = False
        self._gave_up_at: datetime | None = None
        self._hold_lifted_at: datetime | None = None
        self._send_times: deque[datetime] = deque()
        self._target_sends: deque[datetime] = deque()
        self._tasks: set[asyncio.Task[None]] = set()

    def bind(
        self, *, on_sent: SentCallback, on_outcome: OutcomeCallback, allowed: Callable[[], bool]
    ) -> None:
        """Report to a room; ``allowed`` is asked again right before every command."""
        self._on_sent = on_sent
        self._on_outcome = on_outcome
        self._allowed = allowed

    @property
    def target(self) -> int | None:
        """The planned value the device should hold, or ``None`` when it is left alone."""
        return self._target if self._active else None

    @callback
    def async_set_target(self, target: int | None, reason: str) -> None:
        """Follow ``target``; ``None`` stops all work and leaves the device as it is."""
        if target is None:
            self._active = False
            self._cancel_timer()
            return
        if not self._known or target != self._target:
            self._known = True
            self._target = target
            self._attempt = 0
            self._failures = 0
            self._gave_up_at = None
            self._target_sends.clear()
            self._cancel_timer()
        self._active = True
        self.async_check(reason)

    @callback
    def async_check(self, reason: str) -> None:
        """Start bringing the device to the target, unless it is there or work is under way."""
        if not self._active or self._timer is not None:
            return
        if self._gave_up_at is not None:
            if dt_util.utcnow() - self._gave_up_at < COMMAND_HOLD:
                return
            self._gave_up_at = None
        command = self._command()
        if not isinstance(command, Command):
            self.stats.last_skip = command
            return
        self._reason = reason
        self._timer = async_call_later(self.hass, COMMAND_SETTLE, self._async_settled)

    @callback
    def async_forget_repeats(self) -> None:
        """Start the count of repeated commands of the current target afresh."""
        self._target_sends.clear()

    @callback
    def async_device_returned(self) -> None:
        """The device is reachable again: stop waiting out a failure, once per hold."""
        now = dt_util.utcnow()
        if self._gave_up_at is None or (
            self._hold_lifted_at is not None and now - self._hold_lifted_at < COMMAND_HOLD
        ):
            return
        self._gave_up_at = None
        self._hold_lifted_at = now

    @callback
    def async_state_changed(self) -> None:
        """Note when the device first reports the target; verification confirms it later."""
        if self._verifying and self._reached_at is None and self._command() is None:
            self._reached_at = dt_util.utcnow()

    def classify(self, new: int, context: Context, step: int) -> Change:
        """Decide whether a setpoint change of the device came from Termoplan.

        After a manual change the last command is forgotten, so turning the device back to the
        sent value is a manual change too.
        """
        ours = self._context_id is not None and self._context_id in (context.id, context.parent_id)
        change = classify_change(new, ours=ours, sent=self._sent, step=step, now=dt_util.utcnow())
        if change is Change.MANUAL:
            self._forget_command()
        return change

    @callback
    def async_stop(self) -> None:
        """Stop timers and calls under way; the memory of limits and holds stays."""
        self._active = False
        self._cancel_timer()
        for task in self._tasks:
            task.cancel()

    def as_dict(self) -> dict[str, Any]:
        """Describe the actuator for diagnostics."""
        return {
            "target": self.target,
            "attempt": self._attempt,
            "verifying": self._verifying,
            "gave_up_at": None if self._gave_up_at is None else self._gave_up_at.isoformat(),
            "sent": self.stats.sent,
            "confirmed": self.stats.confirmed,
            "failed": self.stats.failed,
            "latencies_s": list(self.stats.latencies),
            "last_error": self.stats.last_error,
            "last_skip": self.stats.last_skip,
        }

    def _command(self) -> Command | Skip | None:
        return plan_command(self._target, read_device(self.hass.states.get(self.entity_id)))

    @callback
    def _async_settled(self, _now: datetime) -> None:
        self._timer = None
        self._send()

    def _send(self) -> None:
        # Asked again here: the unit system or the room's state may have changed since.
        if not self._allowed():
            return
        command = self._command()
        if command is None:
            self._attempt = 0
            return
        if isinstance(command, Skip):
            # Unavailable or switched off: the attempts so far still count.
            self.stats.last_skip = command
            return
        now = dt_util.utcnow()
        _prune(self._send_times, now)
        if len(self._send_times) >= COMMAND_LIMIT:
            self._give_up(Outcome.LIMITED, now)
            return
        if self._attempt == 0:
            _prune(self._target_sends, now)
            if len(self._target_sends) >= COMMAND_REPEATS:
                # The device keeps losing this value; stop before it drains its battery.
                self._give_up(Outcome.FAILED, now)
                return
            self._target_sends.append(now)
        self._attempt += 1
        previous = setpoint_tenths(self.hass.states.get(self.entity_id))
        context = Context()
        self._context_id = context.id
        self._sent = Sent(command.tenths, previous, now)
        self._reached_at = None
        if self._attempt == 1:
            self._first_sent_at = now
            self._on_sent(self.entity_id, command, previous, self._reason)
        else:
            _LOGGER.debug("Retrying %s on %s, attempt %s", command, self.entity_id, self._attempt)
        self._send_times.append(now)
        self.stats.sent += 1
        # The call starts eagerly and a device may report within it, so wait for the report first.
        self._verifying = True
        self._timer = async_call_later(
            self.hass, COMMAND_VERIFY[self._attempt - 1], self._async_verify
        )
        task = self.hass.async_create_background_task(
            self._async_call(command, context), f"termoplan set {self.entity_id}"
        )
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _async_call(self, command: Command, context: Context) -> None:
        data: dict[str, Any] = {
            ATTR_ENTITY_ID: self.entity_id,
            ATTR_TEMPERATURE: from_tenths(command.tenths),
        }
        if command.hvac_mode is not None:
            data[ATTR_HVAC_MODE] = command.hvac_mode
        try:
            async with asyncio.timeout(COMMAND_TIMEOUT.total_seconds()):
                await self.hass.services.async_call(
                    CLIMATE_DOMAIN, SERVICE_SET_TEMPERATURE, data, blocking=True, context=context
                )
        except (HomeAssistantError, TimeoutError, probatio.Invalid) as err:
            # The verification timer retries; the error is kept for diagnostics.
            self.stats.last_error = f"{type(err).__name__}: {err}"[:200]
            _LOGGER.debug("Setting %s failed: %s", self.entity_id, self.stats.last_error)

    @callback
    def _async_verify(self, _now: datetime) -> None:
        self._timer = None
        self._verifying = False
        command = self._command()
        if command is None:
            self._confirmed()
        elif isinstance(command, Skip):
            # Unavailable or switched off meanwhile; a later state change checks again.
            self.stats.last_skip = command
        elif self._attempt < len(COMMAND_VERIFY):
            self._send()
        else:
            self._give_up(Outcome.FAILED, dt_util.utcnow())

    def _confirmed(self) -> None:
        now = dt_util.utcnow()
        reached = now if self._reached_at is None else self._reached_at
        self.stats.latencies.append(round((reached - self._first_sent_at).total_seconds(), 1))
        self.stats.confirmed += 1
        self._attempt = 0
        self._failures = 0
        self._forget_command()
        self._on_outcome(self.entity_id, Outcome.CONFIRMED, 0)

    def _give_up(self, outcome: Outcome, now: datetime) -> None:
        self._gave_up_at = now
        self._attempt = 0
        self._failures += 1
        self.stats.failed += 1
        self._on_outcome(self.entity_id, outcome, self._failures)

    def _forget_command(self) -> None:
        self._sent = None
        self._context_id = None

    def _cancel_timer(self) -> None:
        self._verifying = False
        if self._timer is not None:
            self._timer()
            self._timer = None


def _prune(times: deque[datetime], now: datetime) -> None:
    while times and now - times[0] >= COMMAND_LIMIT_WINDOW:
        times.popleft()


def _ignore_sent(_entity_id: str, _command: Command, _previous: int | None, _reason: str) -> None:
    """Until ``bind``: an actuator is only created by a room, which binds it at once."""


def _ignore_outcome(_entity_id: str, _outcome: Outcome, _failures: int) -> None:
    """Until ``bind``."""


def _never() -> bool:
    return False
