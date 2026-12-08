# ADR 0005: History for the overview card

Date: 2026-12-08. Status: accepted.

## Context
The overview card shows a whole day for every room and up to a week for one room: setpoints,
heating, measured temperature and the plan that was in force. Raw recorder states for a week of
ten rooms are megabytes; the plan for past days must be the plan of that time, not today's.

## Decisions
1. **Aggregation on the server** (`termoplan/history`): one recorder query in the recorder's
   executor, then compact series (spec/api.md). Seven days of two busy rooms take well under
   500 ms and under 100 KB (checked by a test).
2. **The plan comes from schedule revisions,** also for the future part of a day, so the card
   draws no plan it computed itself (ADR 0002).
3. **Measurements hold until the next value.** Home Assistant records a state only when it
   changes; a stable temperature produces no entries for hours. Gaps exist only where the sensor
   was unavailable or unreadable and are sent as `null`. Downsampling (LTTB) runs per run between
   gaps. Found on the dev instance: a template sensor fed by a constant helper showed no line.
4. **Both ends of the recorder query are widened by one microsecond.** The recorder returns the
   states after the start and the last one before it, and excludes the end; a state exactly at
   the start or at "now" would otherwise be lost.
5. **One `schedule_changed` event per editing burst.** Autosaves within two minutes replace the
   revision (ADR 0003) and now log no new event; the dev instance showed dozens of events per
   edit before.
6. **The card fetches what is on screen:** "Whole house" asks for one local day of all rooms
   without measurements (23 or 25 hours on DST days); "Rooms" asks for one room's range with
   720 points. Ranges that include now refresh about every minute; any new schedule revision
   changes the cache key and refetches at once; past days are not refetched.
   Ranges end at the card's clock, not at the last full minute: on a fresh instance the only
   state of a sensor may be seconds old (found by the e2e test in CI).
7. **Deferred:** a live preview of a plan being dragged in the editor (it appears in the overview
   after the autosave, within about a second).
