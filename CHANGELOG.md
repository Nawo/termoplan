# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[PEP 440](https://peps.python.org/pep-0440/), like Home Assistant (`0.1.0b1` is a beta).

## [Unreleased]

## [0.1.0b1] - 2026-12-08
First beta: observes only, never sends commands to devices.

### Added
- Project skeleton: integration stub, card bundle build, CI, local Home Assistant for development.
- Schedule semantics (`spec/schedule.md`): week format with JSON Schema, integer tenths, DST rules
  (gap points fire at the gap end, no revert during the repeated hour), next real change and plan
  segments; identical Python and TypeScript implementations checked by shared and differential
  vectors.
- Integration in observation mode: set up in the UI with rooms proposed from Home Assistant areas
  and edited under Configure (no YAML, no restart), schedules with revision history, room devices and entities, event log of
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
