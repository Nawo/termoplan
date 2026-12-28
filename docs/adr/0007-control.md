# ADR 0007: Control of heating devices

Date: 2026-12-08. Status: accepted. Builds on decisions 1, 4, 6 and 7 of the plan (manual changes
hold until the plan's next real change, re-applying after a restart, `auto` switched to `heat`,
several devices per room) and on ADR 0003 (observation semantics).

## Context
Termoplan now sets real radiator valves in an inhabited house. Wrong commands are uncomfortable;
fighting a person who just turned a knob is worse; flooding a battery valve drains it. Zigbee
valves answer late, sometimes report the old value first, and are unavailable for a while after
a restart. Nothing about their behaviour at the first installation is measured yet, so every
timing below is a starting point that diagnostics will check.

## Decisions
1. **Two switches, both required.** Commands need the global option "Observe only" off and the
   room's control switch on; also Home Assistant must have started plus `STARTUP_GRACE` (60 s),
   and the unit system must be Celsius. Otherwise the room logs `would_command` as before. The
   `control_not_available` repair is gone.
2. **Pure decisions** (`model/control.py`): the device target is the planned value rounded half
   up to the device's `target_temp_step` (0.5 °C when missing) and clamped to `min_temp` and
   `max_temp`. A device holds the target when it is within half a step. Unavailable devices,
   devices without a target temperature, devices that are `off` and devices in a mode other than
   `heat` or `auto` are skipped. `auto` becomes `heat` in the same `climate.set_temperature`
   call when the device offers `heat`; otherwise only the temperature is set.
3. **One actuator per device** (`actuator.py`). A new target waits `COMMAND_SETTLE` (5 s), so
   dragging in the editor or several quick edits send one command. Each attempt is verified after
   30 s, 2 min and 5 min; after the third the actuator gives up for `COMMAND_HOLD` (1 h) or until
   the device comes back from unavailable, and raises the `command_failed_failed` repair. A
   confirmed setpoint removes it. At most `COMMAND_LIMIT` (20) commands per device and hour, for
   any reason; reaching it raises `command_failed_limited`. Calls time out after 20 s.
4. **Who changed a setpoint.** A state change carrying the context of Termoplan's call is its own.
   So is a report within 10 minutes of a command that matches the sent value (devices report in a
   context of their own, sometimes minutes later). A report of the value from before the command
   within 60 s is an echo and ignored. Everything else is manual. Known limit: a person turning a
   valve back to its old value within 60 s of a command is taken for an echo, and Termoplan sends
   the plan again at the next verification. It cannot tell them apart from the state alone.
5. **Manual changes** compare with the device target, not the raw plan, so a valve that can only
   show 21.5 for a planned 21.3 is not an override. An override stops every actuator of the room
   (decision 7 of the plan) and ends at the plan's next real change, when a device is set back to
   the target, or with the new **Resume schedule** button (`override_ended` reason `resumed`).
6. **Re-applying.** Every plan refresh hands targets to the actuators, which send only to devices
   that differ. This covers the start (after the grace period), a device returning from
   unavailable (for example after a battery change, which may reset its setpoint), switching a
   device from `off` back to `heat`, and the five-minute check, which repeats a command a device
   dropped silently.
7. **Log volume.** `command` is logged for the first attempt only; retries go to the debug log.
   Repeated failures of the same target keep the repair but log `command_failed` once. Diagnostics
   show per device: commands sent, confirmed and failed, the last 20 confirmation latencies, the
   last error and why the device was last skipped.
8. **No separate repairs for `auto` or missing `heat`.** Decision 2 handles both without user
   action, so the `device_in_auto_mode` and `heat_mode_unsupported` repairs of the plan are not
   needed.
9. **Deferred:** a resume button in the cards (the entity can be added to any dashboard), and
   merging quick knob turns into one `manual_change` (each step is logged; the override follows
   the last value, so behaviour is unaffected).

## Revisions after review (0.2.0b2)
A review of 0.2.0b1 reproduced seven defects in tests; each now has a scenario in
`tests/integration/test_control.py`.
- Decision 3: a command is confirmed at its verification, when the device still holds the value,
  not at the first report (a valve that shows the value and falls back looped every five
  minutes). A target sent afresh `COMMAND_REPEATS` (3) times within the hour is given up like a
  failed one. Attempts keep counting while the device is unavailable, and a device coming back
  lifts a hold at most once per hold. Right before each command the actuator asks its room
  whether commands are still allowed; a change of the unit system re-checks at once.
- Decision 4: Termoplan's last command is forgotten once confirmed and after a manual change, so
  turning a valve back to that value is a manual change too.
- Decision 5: an override ends "back to plan" only when every available valve of the room holds
  the plan; one valve returning (its own open-window function) does not undo a change on another.
  "Resume schedule" also resets the repeat count. Before Home Assistant has settled, setpoint
  changes without a user do not start an override in a controlled room.
- Actuators live in the hub keyed by entity, so reloads keep limits, holds and the last command.

## Revision for 1.0.0
"Observe only" is off by default for new installations; each room's **Control** switch still
starts off, so a new installation sends nothing until a room is switched on, one room at a time.
The room switches are the safeguard; the global option remains for observing the whole house.
Existing installations keep their stored setting.

## Revision for 1.1.0
The schedule card shows the chosen room's **Control** switch under the room chips. The cards had
no controls until now (decision 9 deferred a resume button); opening the device page to start or
stop control was a detour from where people look after a room. The card sends
`termoplan/control/set`, which has the same effect as the switch entity and is allowed only when
both the plan-editing rule and Home Assistant's permission to control that entity allow it, so the
card never allows more than the entity. `info.can_control` names the rooms; an integration that
does not send it gets no switch in the card, so the API version stays 1 and plan editing keeps
working between an update of the cards and the restart. The switch waits for the answer per room
(focus stays on it), says what its state means, including that observation mode holds the
commands, and a failure names the room. Switching to the state a room already has no longer logs
an event or reconciles the room.
