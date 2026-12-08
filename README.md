# Termoplan

Weekly heating schedules for Home Assistant, edited on a graph, with a whole-house view of plans
and of when heating actually ran.

**Status: under development, not ready for use.** [Polska wersja](README.pl.md).

- An integration that stores schedules and applies them to your `climate` entities (thermostatic
  radiator valves, floor heating, …). Rooms are declared in `configuration.yaml`.
- A schedule editor card: drag points on a graph or type exact times.
- An overview card: all rooms on one time axis, setpoints next to the real heating activity.

## Configuration
Rooms are declared in `configuration.yaml`. After the first restart, changes apply with the
**Termoplan: Reload** action (`termoplan.reload`, administrators only) — no restart needed. If the
new YAML is invalid, the running configuration stays and a repair explains the error.

```yaml
termoplan:
  observation_only: true      # default; this version never sends commands to devices
  edit_permission: all_users  # or: admins
  outdoor_temperature: sensor.outside        # optional
  rooms:
    living_room:              # key: lowercase letters, digits, underscores; keep it stable
      name: Living room
      climate:                # one or more climate entities; each belongs to one room
        - climate.living_room_trv_1
        - climate.living_room_trv_2
      temperature: sensor.living_room_temperature   # optional room sensor
      heating: binary_sensor.living_room_heating    # optional, for devices without hvac_action
      color: orange           # optional: red, pink, purple, indigo, blue, cyan, teal, green,
                              # lime, amber, orange, brown, grey, or #rrggbb
```

Schedules are edited in the cards and stored in Home Assistant, not in YAML. Removing a room keeps
its schedule for 30 days, so a typo in a key does not lose it.

Each room gets a device with: planned temperature, next temperature, next change, manual override,
and a control switch (stored, without effect while Termoplan only observes). The event log
(`termoplan/events`) records manual setpoint changes and what Termoplan would have commanded;
diagnostics contain everything needed to analyse a room.

## Schedule card
Add the card from the dashboard editor ("Termoplan: heating schedule") or in YAML:

```yaml
type: custom:termoplan-schedule-card
title: Heating schedule   # optional
rooms: [living_room, bedroom]   # optional: which rooms, in this order (default: all)
default_room: living_room       # optional
snap_minutes: 5                 # dragging step: 1, 5, 10, 15 or 30
temp_step: 0.5                  # temperature step: 0.1, 0.5 or 1
```

Drag points on the chart (5-minute and half-degree steps by default), double-click to add one,
use the arrow keys and Delete on a selected point, or type exact times in the list; on a phone the
list with − and + is the easiest. Changes save automatically. If someone changes the same day
elsewhere at the same time, the card asks which version to keep. Updating the cards needs only a
browser reload.

## Overview card
```yaml
type: custom:termoplan-overview-card
title: Heating            # optional
rooms: [living_room, bedroom]   # optional
default_view: house       # house | rooms
house_chart: lines        # lines | heatmap
history_range: 24h        # 24h | 3d | 7d
```

"Whole house" shows each room's current temperature and plan, and one day (last week, today or
tomorrow) of every room's setpoint and heating on one time axis, as lines or a heat map. "Rooms"
shows one room over 24 hours, 3 or 7 days: measured temperature, the setpoint the device had,
the plan, heating, manual changes and statistics. History comes from the recorder.

## Development
Requirements: [uv](https://docs.astral.sh/uv/), Node.js 24+, Docker.

```sh
make setup   # install Python and frontend dependencies
make check   # lint, type checks, tests, build
make dev     # local Home Assistant at http://localhost:18123 (dev / dev)
```

Contributor rules are in [AGENTS.md](AGENTS.md); design decisions in [docs/adr](docs/adr).
