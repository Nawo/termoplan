"""What to send to a heating device, and who changed its setpoint (ADR 0007).

The caller reads a climate entity into a ``Device``; these functions decide. Temperatures are
integer tenths of a degree Celsius, like everywhere else in the model.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Final

HEAT: Final = "heat"
AUTO: Final = "auto"
OFF: Final = "off"
# Home Assistant's frontend uses half a degree when a Celsius device reports no step.
DEFAULT_STEP_TENTHS: Final = 5

# A report of the value Termoplan sent counts as its own this long after sending. Sleepy Zigbee
# valves report late; a person choosing exactly the planned value meanwhile changes nothing.
OWN_WINDOW: Final = timedelta(minutes=10)
# Some valves first report the value they had before the command, then the new one.
ECHO_WINDOW: Final = timedelta(seconds=60)


@dataclass(frozen=True, slots=True)
class Device:
    """What a climate entity reports, in the units of the model."""

    available: bool
    hvac_mode: str | None
    hvac_modes: frozenset[str]
    setpoint: int | None
    min_tenths: int | None
    max_tenths: int | None
    step_tenths: int
    supports_target: bool


class Skip(StrEnum):
    """Why a device is left alone although the room is controlled."""

    UNAVAILABLE = "unavailable"
    NO_TARGET = "no_target_temperature"
    OFF = "off"
    MODE = "unsupported_mode"


@dataclass(frozen=True, slots=True)
class Command:
    """Set ``tenths``; ``hvac_mode`` is ``"heat"`` when the device must leave ``auto`` first."""

    tenths: int
    hvac_mode: str | None


class Change(StrEnum):
    """Who changed a device's setpoint."""

    OWN = "own"
    ECHO = "echo"
    MANUAL = "manual"


@dataclass(frozen=True, slots=True)
class Sent:
    """A command as sent: the value, the device's setpoint before it, and when."""

    tenths: int
    previous: int | None
    at: datetime


def round_to_step(tenths: int, step: int) -> int:
    """Round to the nearest multiple of ``step``, halves up.

    Raises:
        ValueError: ``step`` is not positive.
    """
    if step <= 0:
        raise ValueError(f"step must be positive, got {step}")
    return (2 * tenths + step) // (2 * step) * step


def matches(value: int, target: int, step: int) -> bool:
    """Return whether a device showing ``value`` holds ``target``: within half a step."""
    return 2 * abs(value - target) <= step


def device_target(planned: int, device: Device) -> int:
    """The setpoint this device can hold that is closest to the plan, within its limits."""
    value = round_to_step(planned, device.step_tenths)
    if device.min_tenths is not None:
        value = max(value, device.min_tenths)
    if device.max_tenths is not None:
        value = min(value, device.max_tenths)
    return value


def plan_command(planned: int, device: Device) -> Command | Skip | None:
    """Return what to send so the device follows the plan; ``None`` when it already does.

    A device that is off stays off: switching heating off is the user's decision. A device in
    ``auto`` runs its own program, which would fight the plan, so it is switched to ``heat``
    when it offers that mode.
    """
    if not device.available:
        return Skip.UNAVAILABLE
    if not device.supports_target:
        return Skip.NO_TARGET
    if device.hvac_mode == OFF:
        return Skip.OFF
    if device.hvac_mode not in (HEAT, AUTO):
        return Skip.MODE
    target = device_target(planned, device)
    switch = HEAT if device.hvac_mode == AUTO and HEAT in device.hvac_modes else None
    if (
        switch is None
        and device.setpoint is not None
        and matches(device.setpoint, target, device.step_tenths)
    ):
        return None
    return Command(target, switch)


def classify_change(new: int, *, ours: bool, sent: Sent | None, step: int, now: datetime) -> Change:
    """Decide who changed a device's setpoint to ``new``.

    ``ours`` is true when the state change carries the context of Termoplan's service call.
    Devices often report later, in a context of their own, so a report of the sent value soon
    after sending is also Termoplan's, and a brief report of the value from before the command
    is an echo. Everything else is a person, an automation or the device itself.
    """
    if ours:
        return Change.OWN
    if sent is None:
        return Change.MANUAL
    age = now - sent.at
    if age <= OWN_WINDOW and matches(new, sent.tenths, step):
        return Change.OWN
    if age <= ECHO_WINDOW and new == sent.previous:
        return Change.ECHO
    return Change.MANUAL
