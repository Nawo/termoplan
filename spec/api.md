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
  "version": "0.1.0",
  "observation_only": true,
  "edit_permission": "all_users",
  "can_edit": true,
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
again after `termoplan.reload` or a time-zone change, and then replaces everything the client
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
| `would_command` | `reason` (`startup`, `transition`, `schedule_changed`, `time_zone`, `periodic`), `tenths`, `control`, `override`, `devices` (entity → current setpoint in tenths or null) |
| `override_ended` | `reason` (`plan_changed`, `back_to_plan`, `no_schedule`) |
| `control_changed` | `enabled`, `user_id` |
| `config_reloaded` | — |

`would_command` records what control would send; this version never sends commands.
