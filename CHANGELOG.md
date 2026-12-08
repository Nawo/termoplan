# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[PEP 440](https://peps.python.org/pep-0440/), like Home Assistant (`0.1.0b1` is a beta).

## [Unreleased]

### Added
- Integration icon and logo (`custom_components/termoplan/brand/`, shown by Home Assistant 2026.3 and
  later); sources in `docs/brand/`.
- The cards say when the page still runs cards of another version than the integration (after an
  update without reloading the page) and ask to reload it.
- Screenshots in the README.
- The card picker shows live previews of both cards, and their names and descriptions in the user's
  language (they were always English, because the language was read before Home Assistant set it).

### Fixed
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
