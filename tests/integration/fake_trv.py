"""Radiator valves that behave like real ones, including the awkward habits of some.

``FakeValves`` stands in for the climate integration: it registers ``climate.set_temperature``
and answers it the way a profile says a device family does.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from homeassistant.components.climate import ClimateEntityFeature
from homeassistant.const import ATTR_TEMPERATURE
from homeassistant.core import Context, HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_call_later


@dataclass(frozen=True, slots=True)
class Profile:
    """How a device family answers a setpoint command."""

    # Report the new value at once, in the service call's context (like ZHA).
    immediate: bool = True
    # Report (again) after this long, in a context of the device's own (like MQTT devices).
    delay: timedelta | None = None
    # Report the value from before the command two seconds after the immediate report.
    echo: bool = False
    fail: bool = False
    silent: bool = False
    # The call never returns (a radio stack stuck waiting for the device).
    hang: bool = False
    # Takes the value, then goes back to the old one after this long (its own program).
    revert: timedelta | None = None


ZHA = Profile()
MQTT = Profile(immediate=False, delay=timedelta(seconds=8))
ECHO = Profile(echo=True, delay=timedelta(seconds=8))
SLOW = Profile(immediate=False, delay=timedelta(seconds=90))
FAILING = Profile(fail=True)
SILENT = Profile(silent=True)
HANGING = Profile(hang=True)


@dataclass(slots=True)
class Valve:
    """One fake device."""

    profile: Profile
    mode: str
    tenths: int | None
    attributes: dict[str, Any] = field(default_factory=dict)


class FakeValves:
    """Fake climate devices and the ``climate.set_temperature`` service that drives them."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Register the service."""
        self.hass = hass
        self.valves: dict[str, Valve] = {}
        self.calls: list[dict[str, Any]] = []
        hass.services.async_register("climate", "set_temperature", self._async_set_temperature)

    def add(
        self,
        entity_id: str,
        tenths: int | None = 180,
        *,
        profile: Profile = ZHA,
        mode: str = "heat",
        **attributes: Any,
    ) -> None:
        """Add a valve; ``attributes`` override the defaults (limits, step, modes)."""
        self.valves[entity_id] = Valve(
            profile,
            mode,
            tenths,
            {
                "hvac_modes": ["off", "heat", "auto"],
                "min_temp": 5,
                "max_temp": 30,
                "target_temp_step": 0.5,
                "supported_features": ClimateEntityFeature.TARGET_TEMPERATURE,
                "current_temperature": 19.5,
                **attributes,
            },
        )
        self._report(entity_id, Context())

    def set_profile(self, entity_id: str, profile: Profile) -> None:
        """Change how a valve answers from now on (a battery swapped, a fault fixed)."""
        self.valves[entity_id].profile = profile

    def turn(self, entity_id: str, tenths: int, *, user_id: str | None = None) -> None:
        """Someone sets the valve by hand or in the UI."""
        self.valves[entity_id].tenths = tenths
        self._report(entity_id, Context(user_id=user_id))

    def set_mode(self, entity_id: str, mode: str) -> None:
        """Someone changes the valve's mode."""
        self.valves[entity_id].mode = mode
        self._report(entity_id, Context())

    def go_away(self, entity_id: str) -> None:
        """The valve stops answering; Home Assistant marks it unavailable."""
        self.hass.states.async_set(entity_id, "unavailable", {})

    def come_back(self, entity_id: str) -> None:
        """The valve answers again with what it holds."""
        self._report(entity_id, Context())

    def sent_to(self, entity_id: str) -> list[float]:
        """Temperatures sent to one valve, in order."""
        return [c[ATTR_TEMPERATURE] for c in self.calls if c["entity_id"] == entity_id]

    def tenths(self, entity_id: str) -> int | None:
        """The setpoint the valve holds."""
        return self.valves[entity_id].tenths

    def _report(self, entity_id: str, context: Context, tenths: int | None = None) -> None:
        valve = self.valves[entity_id]
        value = valve.tenths if tenths is None else tenths
        attributes = dict(valve.attributes)
        if value is not None:
            attributes[ATTR_TEMPERATURE] = value / 10
        self.hass.states.async_set(entity_id, valve.mode, attributes, context=context)

    async def _async_set_temperature(self, call: ServiceCall) -> None:
        entity_id = call.data["entity_id"]
        self.calls.append(dict(call.data))
        valve = self.valves[entity_id]
        profile = valve.profile
        if profile.fail:
            raise HomeAssistantError("Failed to send request: device did not respond")
        if profile.silent:
            return
        if profile.hang:
            await asyncio.Event().wait()
        previous = valve.tenths
        valve.tenths = round(call.data[ATTR_TEMPERATURE] * 10)
        valve.mode = call.data.get("hvac_mode", valve.mode)
        if profile.immediate:
            self._report(entity_id, call.context)
        if profile.echo:
            if profile.delay is None:
                # The device never took the value: it keeps reporting the old one.
                valve.tenths = previous
            self._later(timedelta(seconds=2), entity_id, previous)
        if profile.delay is not None:
            self._later(profile.delay, entity_id, None)
        if profile.revert is not None:
            self._later(profile.revert, entity_id, previous, keep=True)

    def _later(
        self, delay: timedelta, entity_id: str, tenths: int | None, *, keep: bool = False
    ) -> None:
        @callback
        def report(_now: Any) -> None:
            if keep and tenths is not None:
                self.valves[entity_id].tenths = tenths
            self._report(entity_id, Context(), tenths)

        async_call_later(self.hass, delay, report)
