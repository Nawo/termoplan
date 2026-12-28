# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[PEP 440](https://peps.python.org/pep-0440/), like Home Assistant (`0.1.0b1` is a beta).

## [Unreleased]

## [1.1.0] - 2026-12-28
Control from the schedule card.

### Added
- The schedule card has the chosen room's **Control** switch under the room chips, with a line
  that says what it means (only watching, setting the devices, or held by observation mode).
  It has the same effect as the room's switch entity and is allowed when the user may edit plans
  and Home Assistant lets the user control that entity. The switch appears after Home Assistant
  is restarted with this version.
- WebSocket command `termoplan/control/set` and `can_control` in `termoplan/info`.

### Changed
- Switching control to the state a room already has no longer logs an event.
- The cards' `package.json` declares the MIT licence, like the repository.

## [1.0.3] - 2026-12-19
Fixes from the Home Assistant community store review.

### Fixed
- The time zone is loaded without blocking Home Assistant's event loop, at start-up and when
  the core configuration changes. A zone that cannot be loaded stops the set-up with a clear
  error instead of an exception, and on a later change keeps the last good zone.
- Diagnostics mask Home Assistant user ids (schedule revisions and events).

### Changed
- Development pins Python 3.14, the version Home Assistant 2026.12 runs on (`.python-version`).

## [1.0.2] - 2026-12-11
Calmer setpoint lines.

### Fixed
- Overview: setpoint lines no longer step when another room's line joins or leaves their value.
  A line keeps its place for as long as its own setpoint lasts and moves aside only as far as
  the lines it really meets; a line that meets no other still lies exactly on its value. Late
  device reports (overlaps under five minutes) do not count as meeting.

## [1.0.1] - 2026-12-11
Easier to read for everyone: events in plain words, and setpoint lines on their values.

### Changed
- Overview events start with the room's name and say what happened ("Salon: set to 20.5°"),
  without entity IDs; a device is named only in a room with several, by its Home Assistant name
  (its entity ID only when it has no name).
- The day's numbers have plainer column names: heating time, times heated, average distance
  from the setpoint, off-plan changes. Long room names wrap instead of widening the table.
- A setpoint change in the events is no longer called manual (a valve's window function makes
  them too); "back to the plan" gives its reason in brackets, and an event of an unknown kind
  shows its type instead of "control switched off".
- The setpoint lines are stacked in one pass over time and only when the data change, not on
  every pointer move.

### Fixed
- Overview: a setpoint line is moved aside only while another room has the same setpoint; alone,
  it lies exactly on its value (the warmest room's line used to sit above it all day).

## [1.0.0] - 2026-12-09
First stable release, submitted to the Home Assistant Marketplace (HACS default catalog).

### Changed
- "Observe only" is off by default for new installations. Every room's **Control** switch still
  starts off, so nothing is sent to devices until a room is switched on. Existing installations
  keep their setting.

### Added
- README: an installation section with a Marketplace button.

## [0.2.0b5] - 2026-12-09
Help in a popup, a new logo and less text on the cards.

### Changed
- New icon and logo: three rooms' plans as stacked stepped lines in orange, blue and teal, on no
  background.
- The "?" buttons open the help in a popup instead of unfolding it in the card.
- The overview has no "Heating" heading; set `title` to show one. Its legend says just "heating".
- The editor names the chosen day in the week box ("Week (Sunday)") instead of above the chart.

## [0.2.0b4] - 2026-12-09
Smaller room chips with a heating glow in both cards; the overview's sections can be hidden.

### Changed
- One room chip for both cards: the room's name and temperature, filled with a glow in the room's
  colour while it heats; the overview's large tiles (heating badge, target and next change) are
  gone. In the overview a chip shows or hides its room on the chart (a hollow dot when hidden).

### Added
- Overview options `show_stats` and `show_events` hide the day in numbers and the events.

## [0.2.0b3] - 2026-12-09
Overview fixes from use on a phone.

### Changed
- Overview: setpoint lines that meet are stacked by the room's mean setpoint of the day, the lowest
  at the bottom and the warmest on top, so they cross as little as possible.

### Fixed
- Overview on touch screens: a tooltip opened by a tap closes when it or anything outside the
  chart is tapped.

## [0.2.0b2] - 2026-12-08
Simpler cards, one overview of the day, and fixes of control found in a review of 0.2.0b1.

### Added
- Integration icon and logo (`custom_components/termoplan/brand/`, shown by Home Assistant 2026.3 and
  later); sources in `docs/brand/`.
- The cards say when the page still runs cards of another version than the integration (after an
  update without reloading the page) and ask to reload it.
- Screenshots in the README.
- The card picker shows live previews of both cards, and their names and descriptions in the user's
  language (they were always English, because the language was read before Home Assistant set it).

### Changed
- Simpler cards (ADR 0008): explanations behind a "?" button, copying a day to other days in a
  dialog, and the day selector under the chart. The
  whole-house chart shows heating as a glow in each room's colour (rooms heating at once share
  its height) with a colour legend underneath, instead of a label column and heating lanes; the
  room view drops its heating strip. The overview
  shows one day of the rooms chosen with its tiles instead of separate "Whole house" and "Rooms"
  views: setpoint thick (dashed where set by hand), measured temperature thin, heating as the
  glow, and under the chart each room's numbers for the day and the day's events (eight, then
  "Show all"). New option `chart_rooms`; `default_view` and `history_range` are ignored. The
  editor drops its status box (the room chips show the temperature, also for a single room). The
  observation notice no longer says control is missing.

### Removed
- The heat map of the whole-house chart; a `house_chart` option in a card's YAML is ignored.

### Fixed
- Control (found in a review of 0.2.0b1; ADR 0007):
  - A valve returning to the plan no longer ends a manual change made on another valve of the
    room; the override ends when every valve is back on the plan.
  - A valve that shows the new value and falls back to the old one is no longer taken as
    confirmed: a command counts once the value has held until its verification, and a target
    sent afresh more than three times within an hour is given up with a repair.
  - Switching Home Assistant to °F stops commands at once, including retries under way.
  - Turning a valve back to the value Termoplan sent now ends the manual change.
  - A valve dropping off the network during verifications no longer restarts the attempts, and
    coming back lifts a hold at most once an hour.
  - Setpoints a valve reports while Home Assistant is still starting no longer start a manual
    change in a controlled room (unless a person made them).
  - Reloading Termoplan keeps each valve's command limit, hold and last command.
- Overview: a failed history request is retried; tomorrow is no longer fetched every minute.
- Overview tiles: a long room name no longer clips the "heating" badge on narrow screens; the badge
  moves below the name.

## [0.2.0b1] - 2026-12-08
Second beta: control, off by default.

### Added
- Control of thermostats (ADR 0007), off until both "Observe only" is switched off and a room's
  Control switch is on. At each change of the plan every thermostat of the room gets the planned
  value within its limits and step; `auto` is switched to `heat`, `off` is left alone. Commands
  are confirmed and retried, failures raise a repair, and a limit of 20 commands per device and
  hour protects batteries. Manual changes hold until the plan's next change.
- A "Resume schedule" button per room ends a manual override at once.
- `command` and `command_failed` events, shown in the overview card's room history; diagnostics
  show how each device reacts to commands.

### Changed
- A manual setpoint is compared with what the device can show (its step and limits), not with the
  raw planned value.
- The cards' message for a missing integration points to "Add integration" instead of YAML.

### Removed
- The "Termoplan only observes in this version" repair.

## [0.1.0b2] - 2026-12-08

### Changed
- Termoplan is added in the UI (Settings → Devices & services → Add integration). It proposes a
  room for every area with thermostats, with the area's temperature sensor, and a room for each
  thermostat without an area. Rooms and settings are edited under Configure and apply at once,
  without a restart (ADR 0006).

### Removed
- The `termoplan:` section in `configuration.yaml`, the `termoplan.reload` action and the repair
  for invalid YAML. A leftover section is ignored with a hint in the log and can be deleted. An
  installation of 0.1.0b1 keeps its entry, which starts without rooms: add them under Configure →
  Find new ones in areas. Schedules come back for rooms whose key matches the old YAML key (keys
  of proposed rooms are area IDs), and are kept for 30 days otherwise.

## [0.1.0b1] - 2026-12-08
First beta: observes only, never sends commands to devices.

### Added
- Project skeleton: integration stub, card bundle build, CI, local Home Assistant for development.
- Schedule semantics (`spec/schedule.md`): week format with JSON Schema, integer tenths, DST rules
  (gap points fire at the gap end, no revert during the repeated hour), next real change and plan
  segments; identical Python and TypeScript implementations checked by shared and differential
  vectors.
- Integration in observation mode: rooms from YAML (validated, with `termoplan.reload` and a repair
  for invalid YAML), schedules with revision history, room devices and entities, event log of
  manual changes and of what would be commanded, WebSocket API (`spec/api.md`), diagnostics,
  repairs, English and Polish translations. No code that sends commands to devices.
- Schedule card (`custom:termoplan-schedule-card`): drag, keyboard and list editing, week view,
  copying days, automatic saving with conflict resolution between browsers, visual card editor,
  light and dark themes, phone to laptop layouts, Polish and English. Served with a no-cache loader,
  so card updates need only a browser reload.
- Overview card (`custom:termoplan-overview-card`): room tiles, the whole house on one day (setpoint
  lines or heat map with heating lanes, past days, today and tomorrow), and each room's history
  with statistics and events. History is aggregated by the new `termoplan/history` command.
- One `schedule_changed` event per editing burst instead of one per autosave.
