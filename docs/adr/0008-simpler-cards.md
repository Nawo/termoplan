# ADR 0008: Simpler cards

Date: 2026-12-08. Status: accepted. Deviates from the mockup (`docs/mockup/termoplan.html`).

## Context
After a day of use in a real home the maintainer found both cards too busy: every tool and every
explanation was on screen at once, which made them easy to get lost in, above all on a phone.

## Decisions
1. **Help behind "?".** The editor's instructions and the overview's note about what a day shows
   and its pointer hint open in a modal dialog from a round "?" button at the right of the room
   chips (`ui/popups.ts`); the help remembers nothing. At first the help unfolded inside the card
   and pushed its content down; the maintainer preferred a popup.
2. **Copying a day is a dialog.** It opens a native modal `<dialog>` in the card's shadow root:
   focus handling and Esc come from the browser, a click on the backdrop closes it, and "Copy"
   stays disabled until a day is chosen (a notice under a modal dialog would not be seen). The
   rooms of the overview are chosen with its room chips (decision 8), without a dialog.
3. **The editor keeps the point list and the week with temperatures side by side.** Folding the
   list and replacing the week with plain day buttons was tried and rejected the same day: the
   maintainer wanted to see the week's shape and the exact points at once. "Copy to other days…"
   sits in the week box's header.
4. **No heat map.** The whole-house chart only draws lines. A `house_chart` key left in a card's
   YAML is ignored, so existing dashboards keep working.
5. **The whole-house chart's day selector sits under the chart, on the right**, next to the legend,
   where the eye lands after reading the chart.
6. **The editor has no status box.** The room chips above it already show each room's temperature,
   and the chart shows the plan and "now"; the box repeated both, plus the devices' entity IDs. A
   card with one room shows its chip too, so the temperature stays visible.
7. **Heating is a glow, not a strip.** The whole-house chart lost its label column (setpoint and
   heating captions, room names, heated hours) and its heating lanes; the background is tinted
   in a room's colour while it heats, and rooms heating at once share the chart's height in
   equal bands, in the order of the room chips (`core/history.ts: heatingBands`). A legend under the
   chart explains the line styles; the tooltip still lists every room. This is a trial: with many
   rooms heating at once the bands get thin.
8. **One view instead of "Whole house" and "Rooms".** The overview shows one day of the rooms
   chosen with the room chips (`chart_rooms` sets the first choice; at least one stays chosen): the
   setpoint thick and dashed where set by hand, the measured temperature thin, heating as the
   glow of decision 7. Under the chart, each room's numbers for the day in a small table (on
   narrow cards, labelled blocks) and the day's events of the chosen rooms, eight at first with
   "Show all". The history of every room with a chip is fetched for the day, so choosing rooms
   costs no request. Dropped: the 3- and 7-day ranges, the per-room markers and the outdoor
   temperature line (the history API still returns it). `default_view` and `history_range` are
   ignored in old YAML.
9. **One room chip for both cards** (`cards/shared.ts: roomChip`), replacing the overview's
   tiles: the room's name and temperature, and while the room heats the chip fills with a glow
   in its colour, without the word "heating" (kept for screen readers only; the maintainer wanted
   no explicit label). In the editor the chip picks the room; in the overview it shows or hides
   the room on the chart, a hollow dot marking a hidden one. Long names are shortened. The
   overview's numbers and events can be hidden (`show_stats`, `show_events`). Deviates from the
   mockup, which had no heating glow on the chips.
10. **Accessibility and requests.** The day buttons are a group of toggle buttons, not tabs. An
    event shows its room's name (decision 14), not only its colour. The chart's tooltip is not a
    live region (it follows the pointer; the room chips and the table carry the values). A failed
    history request is retried like today's data; a past day is fetched once, and a future day
    (only the plan) again only when a revision changes it. The setpoint line ends at the server's
    "now", like the measurements.
11. **The whole frontend is held to full coverage**, components included, like the Python code.
12. **Stacked setpoint lines.** Lines with the same value lie a line's width apart, ordered by the
    room's time-weighted mean setpoint of the day (`core/history.ts: stackOrder`): the lowest at
    the bottom, the warmest on top and drawn last, so lines that meet cross as little as possible.
    A line keeps one place for as long as its own value lasts (`core/history.ts:
    stackSegments`), so it steps only where its own setpoint changes. It lies just above the lines
    of lower stack order that it meets at its value; lines that meet, directly or through others,
    are centred on the value, and a line that meets no other lies exactly on it. Overlaps shorter
    than five minutes (`STACK_MIN_OVERLAP`: late device reports) do not count. 1.0.0 gave each
    line one offset for the whole day (the warmest sat above its value even when alone); 1.0.1
    spread only the lines equal at each moment, which made the others step whenever one came or
    left. Accepted now: after one of several lines leaves, the others stay where they were, up to
    a line width or so off centre.
    A tooltip opened by a touch stays until it or anything outside the chart is tapped.
13. **No headings of their own.** The overview no longer shows "Heating" above its chips; like the
    editor, a card shows a title only when `title` is set (Home Assistant's card header). The
    editor names the chosen day in the week box's heading ("Week (Sunday)", "Week (Monday,
    today)") instead of above the chart, and its save status sits next to "?". The legend calls
    the glow just "heating".
14. **Events and numbers in plain words.** An event starts with the room's name and says what
    happened ("Salon: set to 20.5°", "Salon: back to the plan (the plan changed)"); a device is
    named only in a room with several, by its name in Home Assistant (its entity ID only when it
    has no name). A setpoint change is not called manual: a valve's own window function makes
    them too. An event of a kind the cards do not know shows its type. The day's numbers have
    plain column names ("Heating time", "Times heated", "Avg. distance from setpoint", "Off-plan
    changes"). A friend of the maintainer found the cards hard to read for people who are not
    technical; this is the first, cheapest step.
