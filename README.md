# Termoplan

Weekly heating schedules for Home Assistant, edited on a graph, with a whole-house view of plans
and of when heating actually ran.

**Status: under development, not ready for use.** [Polska wersja](README.pl.md).

- An integration that stores schedules and applies them to your `climate` entities (thermostatic
  radiator valves, floor heating, …). Rooms are set up in the UI, proposed from your areas.
- A schedule editor card: drag points on a graph or type exact times.
- An overview card: all rooms on one time axis, setpoints next to the real heating activity.

## Configuration
Settings → Devices & services → **Add integration** → **Termoplan**. Termoplan proposes a room
for every area that has `climate` entities (a thermostat without an area becomes a room of its
own), with the area's temperature sensor when there is one; tick the rooms you want. No YAML and no
restart.

Later changes are under **Configure** on the integration's page, and apply immediately:
- **Edit a room**: name, thermostats (one or more `climate` entities; each belongs to one room), room
  temperature sensor (optional; otherwise the first thermostat's reading), heating indicator
  (optional, for devices without `hvac_action`) and colour.
- **Add a room**, **Remove rooms**, **Find new ones in areas** (thermostats not in any room yet).
- **General settings**: observe only (on; this version never sends commands to devices), who
  may edit schedules (all users or administrators) and an optional outdoor temperature sensor.

Schedules are edited in the cards and stored in Home Assistant. A removed room keeps its schedule
for 30 days, so it comes back if the room is added again.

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
