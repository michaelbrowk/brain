# Widgets on Home

Home is a grid of tiles. Brain draws its own: Today, Mail, the calendar, what
was closed this week. An agent connected over MCP can add tiles beside them.

You say what is on a tile and Brain draws it. There is no HTML, no colour and
no icon to choose, so a widget nobody has seen before still looks like the rest
of Home, follows the dark theme and holds on a phone. Something that has to be
a small program is an app page (`docs/apps.md`), and a widget can open one.

## Before you write one

- Call `list_home_widgets`. Replace a widget under its own `id` rather than
  adding a second one about the same thing.
- Write a widget when it says something the owner can use today. If there is
  nothing to say, write nothing: an empty place on Home is better than a filled
  one.
- Leave alone what is in `hidden`. The owner put it away. A write to a hidden
  widget is saved, answers `hidden: true`, and is not shown.
- Write in the owner's language, short enough to read at a glance.

## A widget

```json
{
  "id": "seoul",
  "title": "Seoul",
  "size": "small",
  "background": "sticker",
  "relevance": 0.7,
  "blocks": [
    { "type": "number", "value": "12", "unit": "days", "note": "until the flight" },
    { "type": "progress", "value": 0.6 }
  ]
}
```

| Field | What it is |
| --- | --- |
| `id` | Lowercase letters, digits and hyphens, up to 48. The same id replaces the tile. Brain's own names are taken |
| `title` | Up to 40 characters |
| `size` | `small` is a square, `medium` is two squares wide, `large` is two by two |
| `background` | `plain`, `sticker` for the yellow paper, or `picture` with a `picture` |
| `picture` | The address of an image already in this notebook, `/_attachments-v2/…` |
| `relevance` | 0 to 1, how much it matters today. 0.5 unless you say |
| `hours` | `{ "from": 7, "to": 11 }` on the owner's clock, when it is only worth seeing then |
| `ttlHours` | How long it stays: 36 hours unless you say, 14 days at most |
| `blocks` | One to five, drawn top to bottom |

Brain decides the order. An overdue task, a letter from a person and the hour
of the day all count, and `relevance` is one part of the sum. A tile the owner
pinned comes first whatever you send.

## The blocks

| `type` | Fields |
| --- | --- |
| `text` | `text`, and `strong` for the line that matters |
| `number` | `value` up to 8 characters, `unit?`, `note?` |
| `list` | `items`, one to seven: `text`, `detail?`, `action?`, `label?`. With a `label` the action is a button at the end of the row, without one the row itself is pressed |
| `bars` | `items`, two to twelve: `label` up to 4 characters, `value`, `current?` for the one that is now |
| `progress` | `value` from 0 to 1, `note?` |
| `image` | `src` from this notebook, `alt` |
| `actions` | `items`, one to three buttons: `label`, `action` |

A tile does not scroll. A widget that would not fit is refused with
`too_large` and how many pixels it is over: take something out or use a larger
size.

## What a press can do

| `do` | Fields |
| --- | --- |
| `open_page` | `page` |
| `open_mail` | `account`, `thread` |
| `complete_task` | `task` |
| `move_task` | `task`, and `to`: `today`, `tomorrow` or `someday` |

You suggest and the owner presses. Nothing here sends a letter, deletes
anything or writes a page. A press on a task has the same Undo a row in Tasks
has. A page or a task has to exist when you write the widget.

A suggestion that has had its answer is crossed out, and a widget whose every
suggestion is answered is gone the next time the owner comes to Home.

```json
{
  "id": "suggestions",
  "title": "Suggestions",
  "size": "medium",
  "relevance": 0.9,
  "blocks": [
    {
      "type": "list",
      "items": [
        {
          "text": "Park the photo archive",
          "detail": "Untouched for 41 days",
          "label": "Someday",
          "action": { "do": "move_task", "task": "TASK_ID", "to": "someday" }
        },
        {
          "text": "Answer Anna about the estimate",
          "detail": "Waiting since this morning",
          "label": "Open",
          "action": { "do": "open_mail", "account": "ACCOUNT_ID", "thread": "THREAD_ID" }
        }
      ]
    }
  ]
}
```

## The headline

`set_home_headline` writes the large line over Home, up to 80 characters and
best under 40. Say the one thing about this day rather than a greeting. It
stands for 12 hours unless you say, and `null` gives the line back to Brain.

## Where it is kept

In `.home/` in the notes folder, one Markdown file per widget and `layout.md`
for what the owner pinned and hid, committed with everything else. Home holds
12 widgets of up to 8 KB. A file that does not parse is left out of the grid
and stays on disk.
