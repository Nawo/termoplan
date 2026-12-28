# Termoplan

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="custom_components/termoplan/brand/dark_logo@2x.png">
  <img alt="Termoplan" src="custom_components/termoplan/brand/logo@2x.png" height="72">
</picture>

Weekly heating schedules for Home Assistant, edited on a graph, with a whole-house view of plans
and of when heating actually ran.

[Polska wersja](README.pl.md).

- An integration that stores schedules and applies them to your `climate` entities (thermostatic
  radiator valves, floor heating, …). Rooms are set up in the UI, proposed from your areas.
- A schedule editor card: drag points on a graph or type exact times.
- An overview card: all rooms on one time axis, setpoints next to the real heating activity.

![The overview card: one day of the chosen rooms, with the day's numbers and events](docs/images/overview-house.png)

<sub>Screenshots show the Polish interface; the cards follow Home Assistant's language.</sub>

## Installation
[![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=Nawo&repository=termoplan&category=integration)

Install **Termoplan** from the Marketplace (HACS) and restart Home Assistant once. The cards come
with the integration: there is no separate dashboard resource to add, and card updates need only
a browser reload.

<!-- ha-marketplace:exclude-start -->
If Termoplan is not in the Marketplace's search yet, add it as a custom repository: Marketplace →
⋮ → **Custom repositories** → `https://github.com/Nawo/termoplan`, type **Integration**.
<!-- ha-marketplace:exclude-end -->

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
- **General settings**: observe only (off by default; when on, Termoplan sends nothing to devices), who
  may edit schedules (all users or administrators) and an optional outdoor temperature sensor.

Schedules are edited in the cards and stored in Home Assistant. A removed room keeps its schedule
for 30 days, so it comes back if the room is added again.

Each room gets a device with: planned temperature, next temperature, next change, manual override,
a **Control** switch and a **Resume schedule** button. The event log (`termoplan/events`) records
manual setpoint changes, commands and what Termoplan would have commanded; diagnostics contain
everything needed to analyse a room, including how quickly each device confirmed its setpoints.

## Control
Termoplan sets a room's thermostats only when **Observe only** is off (Configure → General
settings; off by default) **and** the room's **Control** switch is on (off for every new room).
The switch is on the room's device and, for the room shown, at the top of the schedule card.
Start with one room and watch its events for a few days before switching on the next.

- At each change of the plan, every thermostat of the room gets the planned value, rounded to the
  device's step and kept within its limits. A device in `auto` (its own program) is switched to
  `heat`; a device that is **off stays off**.
- Termoplan waits for the device to report the new value and tries again after 30 s, 2 min and
  5 min. Then it gives up for an hour (or until the device reports again) and raises a repair.
  At most 20 commands per device and hour, to protect batteries.
- A **manual change** on any thermostat of the room (on the device, in Home Assistant or by an
  automation) holds for the whole room until the plan's next change; **Resume schedule** ends it
  earlier. Setting the device back to the planned value ends it too.
- After Home Assistant starts, Termoplan waits a minute, then brings devices that differ back to
  the plan (for example after a battery change). A device that was unavailable is set when it
  returns. A check every 5 minutes repeats commands a device dropped.

## Schedule card
![The schedule card: one day on a graph, its points and the week; copying opens in a dialog](docs/images/schedule-card.png)

On a phone the editor and the overview stack into one column:

<img alt="Both cards on a phone" src="docs/images/phone.png" width="560">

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
use the arrow keys and Delete on a selected point, or type exact times in the list of points; on a
phone that list with − and + is the easiest. Click a day in the week to edit it. **Copy to other days…** copies the day you see. The
**?** button explains the controls. Changes save automatically. If someone changes the same day
elsewhere at the same time, the card asks which version to keep. Updating the cards needs only a
browser reload.

## Overview card
```yaml
type: custom:termoplan-overview-card
title: Heating                  # optional
rooms: [living_room, bedroom]   # optional: rooms with a chip, in this order (default: all)
chart_rooms: [living_room]      # optional: rooms on the chart when the card opens (default: all)
show_stats: true                # optional: the day in numbers under the chart
show_events: true               # optional: the day's events under the chart
```

One day (the last week, today or tomorrow; chosen under the chart) of the rooms selected with the
chips above the chart, on one time axis: the setpoint as a thick line (dashed where it was set by hand), the
measured temperature as a thin line, and heating as a background in the room's colour (rooms
heating at once share its height). Until "now" the setpoint is what the device had, afterwards the
plan. Under the chart: each room's numbers for the day (heating time, times heated, average
distance from the setpoint, changes away from the plan) and the day's events. History comes from the
recorder.

## Development
Requirements: [uv](https://docs.astral.sh/uv/), Node.js 24+, Docker.

```sh
make setup   # install Python and frontend dependencies
make check   # lint, type checks, tests, build
make dev     # local Home Assistant at http://localhost:18123 (dev / dev)
```

Contributor rules are in [AGENTS.md](AGENTS.md); design decisions in [docs/adr](docs/adr).
