"""What Termoplan sends to a device, and how it tells its own changes from manual ones."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta

from hypothesis import assume, given, strategies as st
import pytest

from custom_components.termoplan.model.control import (
    ECHO_WINDOW,
    OWN_WINDOW,
    Change,
    Command,
    Device,
    Sent,
    Skip,
    classify_change,
    device_target,
    matches,
    plan_command,
    round_to_step,
)

NOW = datetime(2027, 1, 11, 6, 0, tzinfo=UTC)
VALVE = Device(
    available=True,
    hvac_mode="heat",
    hvac_modes=frozenset({"off", "heat", "auto"}),
    setpoint=180,
    min_tenths=50,
    max_tenths=300,
    step_tenths=5,
    supports_target=True,
)


@pytest.mark.parametrize(
    ("tenths", "step", "expected"),
    [
        pytest.param(212, 5, 210, id="down"),
        pytest.param(213, 5, 215, id="up"),
        pytest.param(215, 10, 220, id="half-up"),
        pytest.param(214, 10, 210, id="below-half"),
        pytest.param(213, 1, 213, id="tenths"),
        pytest.param(-3, 5, -5, id="negative"),
    ],
)
def test_round_to_step(tenths: int, step: int, expected: int) -> None:
    assert round_to_step(tenths, step) == expected


def test_round_to_step_needs_a_positive_step() -> None:
    with pytest.raises(ValueError, match="positive"):
        round_to_step(210, 0)


@pytest.mark.parametrize(
    ("value", "target", "step", "expected"),
    [
        pytest.param(210, 210, 5, True, id="equal"),
        pytest.param(212, 210, 5, True, id="within-half-step"),
        pytest.param(213, 210, 5, False, id="beyond-half-step"),
        pytest.param(215, 210, 10, True, id="exactly-half-step"),
        pytest.param(211, 210, 1, False, id="tenths"),
    ],
)
def test_matches(value: int, target: int, step: int, expected: bool) -> None:
    assert matches(value, target, step) is expected


@pytest.mark.parametrize(
    ("planned", "device", "expected"),
    [
        pytest.param(213, VALVE, 215, id="rounded-to-step"),
        pytest.param(40, VALVE, 50, id="raised-to-min"),
        pytest.param(320, VALVE, 300, id="lowered-to-max"),
        pytest.param(213, replace(VALVE, min_tenths=None, max_tenths=None), 215, id="no-limits"),
        pytest.param(213, replace(VALVE, step_tenths=1), 213, id="fine-step"),
        pytest.param(60, replace(VALVE, min_tenths=65), 65, id="min-off-step"),
    ],
)
def test_device_target(planned: int, device: Device, expected: int) -> None:
    assert device_target(planned, device) == expected


@pytest.mark.parametrize(
    ("device", "expected"),
    [
        pytest.param(VALVE, Command(210, None), id="heat"),
        pytest.param(replace(VALVE, setpoint=210), None, id="already-there"),
        pytest.param(replace(VALVE, setpoint=212), None, id="within-half-step"),
        pytest.param(replace(VALVE, setpoint=None), Command(210, None), id="no-setpoint"),
        pytest.param(replace(VALVE, hvac_mode="auto"), Command(210, "heat"), id="auto"),
        pytest.param(
            replace(VALVE, hvac_mode="auto", setpoint=210), Command(210, "heat"), id="auto-at-value"
        ),
        pytest.param(
            replace(VALVE, hvac_mode="auto", hvac_modes=frozenset({"off", "auto"}), setpoint=210),
            None,
            id="auto-only-at-value",
        ),
        pytest.param(
            replace(VALVE, hvac_mode="auto", hvac_modes=frozenset({"off", "auto"})),
            Command(210, None),
            id="auto-only",
        ),
        pytest.param(replace(VALVE, available=False), Skip.UNAVAILABLE, id="unavailable"),
        pytest.param(replace(VALVE, supports_target=False), Skip.NO_TARGET, id="no-target"),
        pytest.param(replace(VALVE, hvac_mode="off"), Skip.OFF, id="off"),
        pytest.param(replace(VALVE, hvac_mode="cool"), Skip.MODE, id="cool"),
        pytest.param(replace(VALVE, hvac_mode=None), Skip.MODE, id="no-mode"),
    ],
)
def test_plan_command(device: Device, expected: Command | Skip | None) -> None:
    assert plan_command(210, device) == expected


@pytest.mark.parametrize(
    ("new", "ours", "age", "expected"),
    [
        pytest.param(180, True, timedelta(0), Change.OWN, id="our-context"),
        pytest.param(210, False, timedelta(seconds=5), Change.OWN, id="sent-value-late"),
        pytest.param(212, False, timedelta(seconds=5), Change.OWN, id="sent-value-rounded"),
        pytest.param(210, False, OWN_WINDOW, Change.OWN, id="sent-value-at-window-end"),
        pytest.param(
            210, False, OWN_WINDOW + timedelta(seconds=1), Change.MANUAL, id="sent-value-too-late"
        ),
        pytest.param(180, False, timedelta(seconds=5), Change.ECHO, id="echo"),
        pytest.param(180, False, ECHO_WINDOW, Change.ECHO, id="echo-at-window-end"),
        pytest.param(
            180, False, ECHO_WINDOW + timedelta(seconds=1), Change.MANUAL, id="echo-too-late"
        ),
        pytest.param(230, False, timedelta(seconds=5), Change.MANUAL, id="other-value"),
    ],
)
def test_classify_change(new: int, ours: bool, age: timedelta, expected: Change) -> None:
    sent = Sent(210, 180, NOW - age)

    assert classify_change(new, ours=ours, sent=sent, step=5, now=NOW) is expected


@pytest.mark.parametrize(
    ("previous", "expected"),
    [pytest.param(None, Change.MANUAL, id="unknown-previous"), pytest.param(180, Change.ECHO)],
)
def test_echo_needs_the_previous_value(previous: int | None, expected: Change) -> None:
    sent = Sent(210, previous, NOW)

    assert classify_change(180, ours=False, sent=sent, step=5, now=NOW) is expected


def test_without_a_command_every_change_is_manual() -> None:
    assert classify_change(210, ours=False, sent=None, step=5, now=NOW) is Change.MANUAL


TENTHS = st.integers(-100, 500)
STEPS = st.sampled_from([1, 2, 5, 10])
DEVICES = st.builds(
    Device,
    available=st.just(value=True),
    hvac_mode=st.sampled_from(["heat", "auto"]),
    hvac_modes=st.sampled_from([frozenset({"heat", "auto", "off"}), frozenset({"auto", "off"})]),
    setpoint=st.one_of(st.none(), TENTHS),
    min_tenths=st.one_of(st.none(), st.integers(0, 100)),
    max_tenths=st.one_of(st.none(), st.integers(250, 400)),
    step_tenths=STEPS,
    supports_target=st.just(value=True),
)


@given(TENTHS, STEPS)
def test_rounding_is_idempotent_and_close(tenths: int, step: int) -> None:
    rounded = round_to_step(tenths, step)

    assert rounded % step == 0
    assert round_to_step(rounded, step) == rounded
    assert matches(tenths, rounded, step)


@given(TENTHS, DEVICES)
def test_a_device_at_its_target_needs_nothing(planned: int, device: Device) -> None:
    """Commanding converges: once the device holds the target, nothing more is sent."""
    command = plan_command(planned, device)
    assume(isinstance(command, Command))
    assert isinstance(command, Command)

    after = replace(
        device, setpoint=command.tenths, hvac_mode=command.hvac_mode or device.hvac_mode
    )

    assert plan_command(planned, after) is None


@given(TENTHS, DEVICES)
def test_targets_respect_the_device_limits(planned: int, device: Device) -> None:
    target = device_target(planned, device)

    assert device.min_tenths is None or target >= device.min_tenths
    assert device.max_tenths is None or target <= device.max_tenths
