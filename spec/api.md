# WebSocket API

API version **1** (`API_VERSION` in `const.py`; the cards compare it with their own and ask for a
restart when they differ). All commands need an authenticated connection. Times are ISO 8601 with
offset (UTC). Temperatures are integer tenths of °C. Weeks use the format of
`spec/schedule.schema.json`.

## `termoplan/info`

Returns the configuration and the caller's permissions.

```json
{
  "api_version": 1,
  "version": "1.1.0",
  "observation_only": true,
  "edit_permission": "all_users",
  "can_edit": true,
  "can_control": ["salon"],
  "time_zone": "Europe/Warsaw",
  "outdoor_temperature": "sensor.outside",
  "rooms": [
    {
      "key": "salon",
      "name": "Salon",
      "color": "blue",
      "climate": ["climate.salon"],
      "temperature": "sensor.salon_temperature",
      "heating": null
    }
  ]
}
```

## `termoplan/subscribe`

Replies with an empty result, then sends events. The first event is always `config`; it is sent
again after the rooms or settings change (Configure) or a time-zone change, and then replaces everything the client
knows.

| `type` | fields | meaning |
|---|---|---|
| `config` | `info` (as `termoplan/info`), `config`, `rooms` (key → room state) | full state |
| `room` | `room` (room state) | one room changed |
| `event` | `event` (log entry) | a new entry of the event log |

Room state:

```json
{
  "key": "salon",
  "schedule": { "rev": 3, "week": { "mon": [{ "minute": 0, "tenths": 180 }] } },
  "planned": 180,
  "next": { "at": "2027-01-04T05:00:00+00:00", "tenths": 210 },
  "control": false,
  "override": { "since": "2027-01-04T04:10:00+00:00", "entity_id": "climate.salon", "tenths": 230 }
}
```

`schedule`, `planned`, `next` and `override` are `null` when absent. `next` is `null` for a constant
plan.

## `termoplan/schedule/set`

```json
{ "type": "termoplan/schedule/set", "room": "salon", "week": { … }, "base_rev": 3 }
```

`base_rev` is the revision the client edited (0 when the room had no schedule). Result:
`{ "rev": 4 }`. Errors (`error.code`):

| code | when |
|---|---|
| `unauthorized` | `edit_permission: admins` and the user is not an administrator |
| `unknown_room` | the room key is not configured |
| `invalid_schedule` | the week breaks `spec/schedule.md`; `message` is `"<code> at <path>"` |
| `revision_conflict` | someone saved since `base_rev`; the client reconciles with the `room` event |

Saves by the same user within two minutes of the previous revision replace it (autosave while
editing); the revision number still increases.

## `termoplan/control/set`

```json
{ "type": "termoplan/control/set", "room": "salon", "enabled": true }
```

Switches a room's control on or off, with the same effect as its **Control** switch entity (same
state, same `control_changed` log entry). Allowed when the user may edit plans (`can_edit`) and
Home Assistant lets the user control the room's switch entity; `info.can_control` lists the rooms
this holds for. The room's `room` event with the new state is sent before the result
`{ "control": true }`. Asking for the state the room already has changes and logs nothing.
Errors: `unknown_room`, then `unauthorized`. Added in 1.1.0 together with `can_control`, which
integrations before it do not send; the API version stays 1, as older clients keep working.

## `termoplan/events`

```json
{ "type": "termoplan/events", "room": "salon", "before_id": 120, "limit": 200 }
```

All fields except `type` are optional; `limit` is 1–1000 (default 200). Result:
`{ "events": [ … ] }`, newest first. Entries are kept for 30 days (at most 5000).

```json
{ "id": 118, "at": "2027-01-04T05:00:00+00:00", "room": "salon", "type": "would_command", "data": { … } }
```

| `type` | `data` |
|---|---|
| `schedule_changed` | `rev`, `user_id` |
| `manual_change` | `entity_id`, `old`, `new` (tenths), `user_id` (null for devices and automations without a user) |
| `would_command` | `reason` (see below), `tenths`, `control`, `override`, `devices` (entity → current setpoint in tenths or null) |
| `command` | `entity_id`, `tenths` (sent, after the device's step and limits), `hvac_mode` (`heat` when leaving `auto`, else null), `previous` (setpoint before, tenths or null), `reason` |
| `command_failed` | `entity_id`, `tenths`, `reason` (`failed`: not confirmed after every attempt; `limited`: command limit reached), `error` (last service error or null) |
| `override_ended` | `reason` (`plan_changed`, `back_to_plan`, `no_schedule`, `resumed`) |
| `control_changed` | `enabled`, `user_id` |
| `config_reloaded` | — |

Reasons: `startup`, `transition`, `schedule_changed`, `time_zone`, `periodic`, `control` (control
switched on), `resumed` (resume button), `override` (a manual change started or ended an
override), `device` (the device came back or changed mode), `config` (the unit system changed).

`would_command` is recorded when the plan changes while commands are not allowed (observation
only, control off, Home Assistant still starting or not using °C). When they are allowed, each
device that differs from the plan gets a `command` instead; retries are not logged, and repeated
failures of the same target are logged once (ADR 0007). Setpoint changes that Termoplan
recognises as its own, or as a device echoing its previous value, are not `manual_change`.

## `termoplan/history`

```json
{
  "type": "termoplan/history",
  "start": "2027-01-03T23:00:00.000Z",
  "end": "2027-01-04T23:00:00.000Z",
  "rooms": ["salon"],
  "measured_points": 720
}
```

`start` and `end` are ISO times with an offset, at most 8 days apart; `end` may lie in the future
(the plan covers it, recorded data stops at "now"). `rooms` defaults to all configured rooms.
`measured_points` (0–2000, default 0) is roughly how many points of the measured temperature to
return per room; 0 leaves measurements out. Errors: `invalid_range`, `unknown_room`,
`recorder_unavailable`.

Result (times are epoch milliseconds, values tenths of °C):

```json
{
  "start": 1798930800000,
  "end": 1799017200000,
  "now": 1798966800000,
  "rooms": {
    "salon": {
      "measured": [[1798930800000, 196], [1798952400000, null], [1798956000000, 201]],
      "setpoint": [[1798930800000, 180], [1798952400000, 210]],
      "heating": [[1798952400000, 1798956000000]],
      "plan": [[1798930800000, 1798952400000, 180], [1798952400000, 1799017200000, 210]],
      "events": [ … ]
    }
  },
  "outdoor": [[1798930800000, -20]]
}
```

- `measured`: the room's temperature sensor (or the first climate entity's
  `current_temperature`), downsampled with LTTB. Home Assistant records a value only when it
  changes, so each value holds until the next entry; `null` marks the start of a gap (unavailable
  or unreadable). Each run between gaps keeps at least three points, so the count can exceed
  `measured_points` slightly.
- `setpoint`: the first climate entity's target temperature as steps (`null`: unknown).
- `heating`: half-open intervals when the room heated: the `heating` entity was on, or any of
  the room's climate entities reported `hvac_action: heating`.
- `plan`: the plan in force, from the schedule revisions; `null` before the first revision.
- `events`: log entries of the room in the range (`manual_change`, `override_ended`,
  `schedule_changed`, `control_changed`, `command`, `command_failed`).
- `outdoor`: the configured outdoor sensor like `measured`, or `null`.
