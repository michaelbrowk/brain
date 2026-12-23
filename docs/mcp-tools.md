# Brain MCP tools

Every tool Brain registers on `/api/mcp`, the scope it is declared against,
what it takes, what it answers and what it turns down. Connecting and
authorizing is `docs/mcp-oauth.md`.

The endpoint needs `BRAIN_PUBLIC_ORIGIN` set to the exact origin the browser
shows. An https origin is the ordinary case. Plain `http` is accepted only when
the host is the owner's own network — loopback, a private or link-local address,
or a name ending in `.local`, `.lan`, `.home.arpa` or `.internal` — so a house
install on `http://brain.lan` or `http://192.168.1.10:3000` has MCP without a
TLS terminator in front of it. Brain logs one warning when it starts serving
such an origin, and it is worth reading: the bearer tokens cross that network in
the clear, and anything else on it can read them. Every other `http` origin,
including a public name like `http://brain.example.com`, is refused.

No variable turns that refusal off. MCP on a public name needs a TLS terminator in front of Brain: it holds the
certificate, answers on `https://`, and forwards to Brain on the loopback, and
`BRAIN_PUBLIC_ORIGIN` is set to the `https://` origin it answers on. The
installer sets one up with Caddy when it is given a domain (`BRAIN_DOMAIN`, see
`README.md`), and `ops/nginx/brain.conf.example` is the same terminator for
nginx on a host with nothing in front of it. A house install that wants its
tokens off the clear can do the same on its private name with a certificate
from its own authority, since an `https` origin is accepted on any host.

Two rules hold for every row. An answer is JSON in one text block, so a client
parses `content[0].text` and nothing else. A refusal Brain decided on is an
`{ error, reason }` object with `isError` set, not a transport error, so the
agent reads why and stops rather than retrying blind. A transport error from
this endpoint is a bug.

Scope is what the connection must already hold. `brain:read` is the floor every
connection has, so a row with no scope named needs nothing beyond it. A tool
called without its scope answers `insufficient_scope` and names the scope it
wanted, and the gate runs on the tool name before the handler, so nothing is
read or written on the way to that answer. A batch is gated on every scope
every call in it needs, so a batch holding one call this connection cannot
make is refused whole and none of the others run. Scope closure is in
`docs/mcp-oauth.md`: send implies mail, mail implies read, import implies
write implies read, and mail never implies write.

## What an agent should know

Rules no single row states.

- **Tool arguments contain at most 10,000 array elements and object members
  combined.** The SDK checks this before schema validation, including invalid
  input. A small byte payload with thousands of invalid items is still refused
  before any store operation. Split larger structured operations into batches.
- **The largest request this endpoint accepts is 16 MiB.** The whole body, so a
  batch is measured whole and an app's base64 assets count towards it at their
  encoded length. Over it the answer is HTTP `413` with
  `{ error, reason: "too_large" }` and no tool is called at all — there is no
  tool result, so there is no `isError` envelope to read it out of. Every tool's
  own cap sits well under it: an app entry is 2 MiB and its asset set 10 MiB,
  and both are measured on what you sent rather than on what it becomes — the
  entry as its own bytes, the assets as the length of their base64 before any of
  it is decoded — so an oversized build costs one round trip rather than the
  memory it claimed.
- **A refusal is an answer, not an error.** Read it and do not retry a
  permanent one. Every tool but the `notion_*` family answers the same two
  fields: `error` is the sentence and `reason` is what names the cause, which
  is the machine code wherever the refusal has one and otherwise the field,
  the id or the measurement. Branch on `reason`. A refusal with more to hand
  back puts it in a third field beside those two, `currentRev` on a
  `write_page` conflict, `currentWhen` on a repeating-task conflict, and
  `currentBodyRev` on a task-notes conflict. The import tools keep
  the `{ error, code }` their own contract has, which `docs/notion-import.md`
  owns.
- **`store_failed` is the notes folder failing.** A full disk, a read-only
  mount, a permission. It is a refusal like any other, one sentence of Brain's
  own and that code, and it carries neither the store's message nor a path.
  The page tools, the task tools and `save_mail_attachment` all answer it, and
  every write that meets it still writes its activity line. Retry it once the
  disk is not what it was, not in a loop.
- **`module_off` is a module the owner switched off.** The mail and task tools
  stay listed and stay in the scopes, and each answers
  this code with one sentence naming where the switch is: "Mail is turned off
  in Settings › Modules" or "Tasks are turned off in Settings › Modules".
  Nothing is deleted by a switch and nothing is queued behind it, so do not
  retry and do not work around it; tell the person which switch to flip. Every
  other tool is unaffected, notes and app pages included.
- **`search_backend` is the search engine failing, which is not the notes
  folder failing.** Only `search` answers it. Brain searches through ripgrep,
  and the four things that stop it are the `rg` binary missing from the
  release or off `PATH`, a search that ran past its three seconds, a single
  output line over 512 KB, and a bad exit. A broad query is no longer one of
  them: `search` runs the whole query as a phrase and then each of its words,
  and each of those runs stops after 300 matches and answers what it read. So a
  word that is in most of the notes costs you the rest of its own matches —
  a page whose only tie to that word sits past the first 300 can be missed —
  rather than costing you the answer. The sentence is Brain's own and names
  nothing of the machine —
  ripgrep's own stderr stays in the server's log, so a bad exit says only which
  code it was. A narrower query is worth one retry for the timeout — the others
  need somebody to fix the release or the note, so do not loop, and do not read
  it as a folder you should stop writing to.
- **`read_mail_message` may answer `state: "fetching"`.** Call it again. Each
  call re-records the demand that keeps the body in the service's cache, so an
  agent that stops asking loses the body it was waiting for.
- **`send_mail` and `reply_mail` need an `idempotencyKey` of 16 to 128
  characters from `A-Z`, `a-z`, `0-9`, `_` and `-`.** Reusing a key replays the
  same result. Reusing it with different content is refused.
- **`complete_task` and `reopen_task` need `today` as your own local calendar
  date.** The answer says which list the record is in for that day, and a
  repeating task's next occurrence is computed from it. The server has no
  caller's time zone to fall back on. `list_tasks` falls back to the owner's
  own zone; `get_task` does not need a date.

## What the hints say

Every tool carries all four of MCP's tool annotations, and none of them is
left to a default. `tools/list` returns them under `annotations`, beside a
human `title`. They are hints: they describe what a tool does, they are not
the permission system. Scope is the permission system, and it is the column
in every table below.

A host reads them to decide what to confirm before it calls. Four words, one
per hint, in the order the tables below use them:

- **`read` / `write`** — `readOnlyHint`. Whether the tool changes anything.
- **`keeps` / `destroys`** — `destructiveHint`. Whether the change can be
  taken back. Every note and task write is `keeps`: the notes folder is a git
  repository and each save is a commit, so the version a write replaced is
  still there. `destroys` is for the six that cannot be undone from inside
  Brain — the two deletes, a triage move to trash or spam, the two sends, and
  the import abort.
- **`idempotent` / `repeats`** — `idempotentHint`. Whether the same call made
  twice leaves what one call left, or a second thing.
- **`local` / `outside`** — `openWorldHint`. Whether the tool stays inside the
  notes folder, or reaches a service Brain does not own. Every mail tool is
  `outside` because it talks to the mail service. Every `notion_*` tool is
  `outside` because it is one step of an import whose other end is Notion.

| Tool | Hints |
| --- | --- |
| `connection_check` | read keeps idempotent local |
| `list_tree` | read keeps idempotent local |
| `read_page` | read keeps idempotent local |
| `search` | read keeps idempotent local |
| `create_page` | write keeps repeats local |
| `write_page` | write keeps idempotent local |
| `append_page` | write keeps repeats local |
| `update_meta` | write keeps idempotent local |
| `move_page` | write keeps idempotent local |
| `delete_page` | write **destroys** idempotent local |
| `list_tasks` | read keeps idempotent local |
| `get_task` | read keeps idempotent local |
| `list_task_categories` | read keeps idempotent local |
| `create_task_category` | write keeps idempotent local |
| `update_task_category` | write keeps idempotent local |
| `create_task` | write keeps repeats local |
| `promote_task_line` | write keeps repeats local |
| `update_task` | write keeps idempotent local |
| `complete_task` | write keeps idempotent local |
| `reopen_task` | write keeps idempotent local |
| `delete_task` | write **destroys** idempotent local |
| `list_mail_accounts` | read keeps idempotent outside |
| `list_mail_threads` | read keeps idempotent outside |
| `search_mail` | read keeps idempotent outside |
| `get_mail_thread` | read keeps idempotent outside |
| `read_mail_message` | read keeps idempotent outside |
| `get_mail_send_status` | read keeps idempotent outside |
| `update_mail_thread` | write **destroys** idempotent outside |
| `save_mail_attachment` | write keeps idempotent outside |
| `send_mail` | write **destroys** idempotent outside |
| `reply_mail` | write **destroys** idempotent outside |
| `notion_find_page` | read keeps idempotent outside |
| `notion_inspect_candidate` | read keeps idempotent outside |
| `notion_verify_attachment` | read keeps idempotent outside |
| `notion_verify_finalized_attachment` | read keeps idempotent outside |
| `notion_adopt_page` | write keeps idempotent outside |
| `notion_reserve_page` | write keeps idempotent outside |
| `notion_upload_attachment` | write keeps idempotent outside |
| `notion_finalize_page` | write keeps idempotent outside |
| `notion_abort_page` | write **destroys** idempotent outside |
| `create_app_page` | write keeps repeats local |
| `write_app_page` | write keeps idempotent local |
| `read_app_page` | read keeps idempotent local |
| `list_home_widgets` | read keeps idempotent local |
| `write_home_widget` | write keeps idempotent local |
| `delete_home_widget` | write keeps idempotent local |
| `set_home_headline` | write keeps idempotent local |

Two rows carry a note the four words cannot.

- **`update_mail_thread` is one tool covering six changes**, and two of them,
  trash and spam, take a thread out of the mailbox the owner reads. It is
  marked `destroys` for the worst of the six, so a host confirming it is
  confirming the right one. Marking a thread read is not destructive and is
  confirmed all the same.
- **`get_mail_send_status` is `read` in the sense the hint asks about**: no
  mail moves and the answer is the same every time. It does fill in the Sent
  caption's own mark, because the moment a status is read is the one moment
  the operation id and its thread are both known. Both writes are write-once
  and neither is reachable by the caller.

`app/api/mcp/tool-annotations.test.ts` asserts this table against the server's
own `tools/list`, in these same words. A tool registered without a title or
without all four hints fails there.

## Notes

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `connection_check` | | none | `status`, per-check results, `access` with `read`, `write`, `import`, `mail` and `mailSend`, the root page count and the granted scopes | `store_failed` |
| `list_tree` | | none | the whole page tree: ids, titles, icons, nesting | `store_failed` |
| `read_page` | | `id` | the page's meta, its markdown and its `rev` | `store_failed`. An id that is not a page surfaces as a transport error today rather than an `{ error }` answer |
| `search` | | `query` | matching pages with snippets, the whole-query matches first | `search_backend`, in ripgrep's own sentence: the binary missing, a timeout, one line over 512 KB, a bad exit. A broad word is capped, not refused. `store_failed` |
| `write_page` | `brain:write` | `id`, `markdown`, `rev?` | the written page's meta and new `rev` | `rev_conflict`, with `currentRev` to re-read from. `store_failed` |
| `append_page` | `brain:write` | `id`, `markdown` | the page's meta after the append | `store_failed` |
| `create_page` | `brain:write` | `title`, `parentId?`, `markdown?`, `icon?`, `status?` | the new page's meta, including its id. An eligible parent receives a standalone child link unless it already links the child | `parent not found`, and it says the page was not created so the client does not retry at the root. `store_failed` |
| `update_meta` | `brain:write` | `id`, `title?`, `icon?`, `category?`, `status?`, `view?`, `public?` | the page's meta after the change | `public: true`, with `share_disclosure_required`: only the owner's own disclosure flow turns sharing on. `store_failed` |
| `move_page` | `brain:write` | `id`, `newParentId?`, `beforeId?` | the moved page's meta plus `unlinkedFrom`, the old parent whose body lost its standalone child link(s). The eligible new parent receives a link unless it already links the child; sibling reorders edit no body | `store_failed` |
| `delete_page` | `brain:write` | `id` | `{ ok: true }`. The page and its subtree go to Trash and are recoverable; standalone links to the child are removed from its eligible parent, while inline mentions stay | `store_failed` |

## Apps

An app page is a page whose body is an HTML application the owner runs inside
Brain, in a sandboxed frame with no network of its own. Building one needs
`brain:write` and nothing more — an app is a page — so what governs it is a
rule rather than a scope.

**An app is the last resort, not a shortcut.** Build one only when the owner
asked for an app, or when what they asked for cannot be done with the
notebook's own means: a page, a table, a checklist, tasks, mail, a collection
view. Say which it was before building. Do not build an app to work around a
missing Brain feature without naming the gap — the right move then is a page
plus a note to the owner. `create_app_page` carries this rule in its own
description, and `docs/apps.md` is the whole of it: the frame, the bridge's ten
requests, the limits, the kit and the design rules. Read it before the first
one.

`reason` is required on a build and is the owner's own request in one line. It
is kept on the page as `app.reason` and shown in the page head, so the owner
can see why an app appeared. It never enters the activity log or the bell.

Both writes run the entry through a lint before anything is written, and refuse
`lint_failed` with `rule` and a 1-based `line` beside the two standard fields.
The three rules are `color_scheme` (nothing declares one and the entry asks for
no kit), `hard_coded_colour` (a colour written out rather than read from a
`var(…)` token) and `external_resource` (an `@import` or a `src` / `href` /
`url()` reaching another origin, which the frame's policy blocks silently).
Nothing is created or replaced when the lint refuses.

The three caps are an entry of 2 MiB, an asset set of 10 MiB and a state of
256 KiB, and all three answer `too_large` with the same sentence. The entry is
measured as its own bytes and the asset set as the length of the base64 you sent
rather than as what it decodes to, so a build over either one is refused before a
single asset is materialised.

An app may own at most 64 pages. A build asking for more than that is refused by
input validation before the tool runs at all, as a schema error rather than as
one of the words below, and `write_app_page` does not take `owns`. The cap's own
word, `too_many_owned`, belongs to the frame's `create.page`: an app that mints
pages while it runs meets it there, and a build meets it only if it lands on an
app whose list the frame has already filled. Either way it is a full list rather
than a notes folder that failed, and nothing about the disk will change it.

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `create_app_page` | `brain:write` | `title`, `reason`, `description`, `entryHtml`, `parentId?`, `icon?`, `assets?` as `[{ name, base64 }]`, `owns?` as `[{ title, icon?, markdown? }]`, `state?` | the new page's `id` and `title`, its `app` map, and the `owns` children it created with their ids | `bad_request` for a missing `reason`, `lint_failed` with `rule` and `line`, `too_large` for an entry, an asset set or a state over the caps, `bad_type` for an asset name an app may not hold, `too_many_owned` for an app whose owns list the frame has already filled — more than 64 in the call itself is a schema error, not this. `store_failed` |
| `write_app_page` | `brain:write` | `id`, `rev`, `entryHtml?`, `assets?` | the page's `id`, `title` and its `app` map with `version` bumped | `not_found` for a page that is not an app, `rev_conflict` with `currentRev` to re-read from, `lint_failed`, `too_large`, `bad_type`, `too_many_owned`. `store_failed` |
| `read_app_page` | | `id` | `{ id, title, rev, app, entryHtml, assets }`, where `assets` is the list of names and not their bytes | `not_found`. `store_failed` |

`write_app_page` keeps `owns` and `state` from the live page and takes neither
as an argument: widening what an app's frame may write is the owner's business,
not a rebuild's. Assets left out are kept and an empty array clears them. To
change the description the owner reads, use `write_page` on the app page, which
also answers the `app` map like any other page read.

## Home

An agent can put a tile on the owner's Home by describing it: a title, a size
and up to five blocks, which Brain draws. `docs/home-widgets.md` is the whole of
it, with examples. Read it before the first one.

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `list_home_widgets` | | none | `{ headline, widgets, pinned, hidden, limit }` | `store_failed` |
| `write_home_widget` | `brain:write` | `id`, `title`, `size`, `blocks`, `background?`, `picture?`, `relevance?`, `hours?`, `ttlHours?` | `{ id, expires, hidden }`, where `hidden` says the owner has put this tile away | `not_found` for a page or a task that is not there, `too_large` for a tile that would not fit or a file over 8 KB, `too_many` past 12, `bad_request` |
| `delete_home_widget` | `brain:write` | `id` | `{ ok: true }` | `not_found` |
| `set_home_headline` | `brain:write` | `text` or `null`, `ttlHours?` | `{ ok: true }` | `bad_request` |

Pinning and hiding are the owner's, and there is no tool for either. The three
writes are in the activity log and do not ring the bell.

## Tasks

Automatic parent links exclude boards, collections, collection rows and app
parents. Creating an app under an ordinary parent files the app there; its
owned children do not change the app's description. Parent edits use normal
revision-checked saves, history and live updates, retaining agent attribution.

A task is a record, not a note. A derived list is read against a day, so
`list_tasks` takes the caller's own calendar date as `today`. Leave it out and
Brain uses the owner's own time zone, the one Settings, Account holds. With no
zone captured and no `today`, the read is refused rather than answered in UTC.
The Inbox is the exception: it is a property of the record alone, so it needs
neither a day nor a zone. The logbook and All tasks need a UTC offset as well,
because a completion is one instant and the day it falls on is the caller's.
All tasks includes open tasks and the existing 30-day window of completed
tasks; it is not an unlimited completion archive. Today includes overdue
tasks, using the same rule as the interface.

A completion does not leave its list. A ticked task stays in the list it was
in, struck through, until the day changes, and only then does it reach the
logbook. So a list read that follows a completion carries `offsetMinutes` too.
Without one the day is UTC's, and a completion near midnight moves lists under
the agent that made it.

`time` is `HH:MM`, 24 hour, in the owner's zone, and a written time that is not
that shape is refused as `bad_time` in the same `{ error, reason }` every other
refusal uses, rather than as a schema error with no reason to branch on. `null`
clears it. `evening` is `true` or absent, never `false`. Both are statements about a day, so both need `when` to be a day
rather than `someday`, and a later change that parks the task or sends it back
to the Inbox clears them whether or not the call names them. `remindedAt` is
not a field any tool can set: clearing `time` is how a reminder is stopped, and
the store clears the mark itself.

`body` is the task's Notes field, as Markdown. Read it with `get_task`; list
responses stay compact and contain task metadata only. To edit Notes, send
the `bodyRev` from that read with the new `body`. A stale revision returns
`reason: "conflict"` and `currentBodyRev`, without applying any part of the
update. Read the task again and reconcile the edits before retrying. An empty
string clears Notes; `null` is not accepted. `bodyRev` without `body` is also
refused.

`relatedPageIds` links up to 64 unique, existing Brain pages for context. It
does not move the task or attach it to a checkbox. On update, `[]` or `null`
clears these links. The source checkbox still owns the title and completion
of a promoted task.

The category catalog stores names and emoji independently of task creation.
Creating an existing normalized name returns the existing category. Updating
a category changes its icon; `null` clears it. Renaming or deleting categories
is not part of this contract.

Every task write records one line in the activity log, carrying the tool, the
record's id when there is one, the note's id for a promote, and the outcome.
Titles, Notes, category names and revision tokens do not enter that log.

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `list_tasks` | | `list?` as `inbox`, `today`, `upcoming`, `someday`, `all` or `logbook`, `page?`, `today?`, `offsetMinutes?`, `category?` | `{ tasks }` for every list but the logbook, which answers `{ entries }`, one per completion, each with its own `key` | `bad_today` for a day that is not `YYYY-MM-DD`, `bad_offset` for an All tasks or logbook read with no offset and no zone, the no-zone refusal for a derived list with neither a day nor a captured zone, and `missing_list` for a call naming neither a list nor a page. `store_failed`. `module_off` |
| `get_task` | | `id` | `{ task, body, bodyRev }`, including whether its source line was removed and its related page IDs | `bad_id`, `not_found`, `page_trashed`. `store_failed`. `module_off` |
| `list_task_categories` | | none | `{ categories }`, each with `name` and optional `icon` | `store_failed`. `module_off` |
| `create_task_category` | `brain:write` | `name`, `icon?` | `{ category }`, newly created or already present under the normalized name | whatever the category record refuses. `store_failed`. `module_off` |
| `update_task_category` | `brain:write` | `name`, `icon` as a string or `null` | `{ category }` with its updated or cleared icon | `category not found`, whatever the category record refuses. `store_failed`. `module_off` |
| `create_task` | `brain:write` | `title`, `when?`, `time?`, `evening?`, `deadline?`, `category?`, `repeat?`, `body?`, `relatedPageIds?` | `{ task }`, unlinked: it owns its own completion, with optional related context pages | whatever the record refuses, as `that task change was refused` with the record's own reason, for instance `time needs a day to be a time on`. `bad_time` for a `time` that is not `HH:MM`. `store_failed`. `module_off` |
| `promote_task_line` | `brain:write` | `page`, `line` as a zero-based markdown line number or the line's own text with runs of whitespace collapsed, `when?`, `time?`, `evening?`, `deadline?`, `category?`, `body?`, `relatedPageIds?` | `{ task }`, linked to that checkbox line, with the anchor the editor's own promote builds. The note's category is inherited unless one is named here | `that line is not a checkbox`, `that line appears more than once, pass its line number`, `that line is empty`, `that line already has a task` naming the record that has it, `bad_page`, and `not_found` for a note that is not there. `bad_time` for a `time` that is not `HH:MM`. `store_failed`. `module_off` |
| `update_task` | `brain:write` | `id`, `title?`, `when?`, `time?`, `evening?`, `deadline?`, `category?`, `repeat?`, `relatedPageIds?`, `body?`, `bodyRev?`. Omitted fields stay unchanged; `null` clears nullable metadata, and `body: ""` clears Notes | `{ task }` after the change; read again for the new `bodyRev` | `bad_id`, `not_found`, whatever the record refuses. `conflict` with `currentBodyRev` for stale Notes. `expectedWhen` and `remindedAt` are refused as unknown arguments. `bad_time` for a `time` that is not `HH:MM`. `store_failed`. `module_off` |
| `complete_task` | `brain:write` | `id`, `today`, `offsetMinutes?`, `expectedWhen?` | `{ task, list }`, where `list` is the list the record is in for that day, which is the list it was already in. An ordinary task's completion uses `today` for that answer alone; a repeating one's next occurrence is computed from it | `bad_id`, `not_found`, and `conflict` with `currentWhen` when a repeating task has moved since the caller last read it. `store_failed`. `module_off` |
| `reopen_task` | `brain:write` | `id`, `today`, `offsetMinutes?` | `{ task, list }`, the list the record lands back in for that day. Unticking a repeating task restores the instance its newest completion came from | `bad_id`, `not_found`, `conflict`. `store_failed`. `module_off` |
| `delete_task` | `brain:write` | `id` | `{ ok: true }`. A linked task's checkbox line stays in its note, and the record that pointed at it is what goes | `bad_id`, `not_found`. `store_failed`. `module_off` |

Every code named in the task rows above is the `reason` on the refusal, with
the sentence beside it in `error`.

`list_tasks` with `page` answers a different question, so it takes nothing
else. It hands back `{ tasks }`: every record that note owns, linked and
detached, done and open, whatever their age, because the editor draws a word on
every task line whatever state its record is in. A `list`, a `today`, an
`offsetMinutes` or a `category` beside it is refused as `unexpected_list`,
`unexpected_today`, `unexpected_offset` or `unexpected_category`, and a page id
that is not an id is `bad_page`. This is a source-checkbox lookup, not a filter
by `relatedPageIds`.

A linked task cannot repeat. The record refuses `repeat` and `page` together,
because a repeating task advances its own `when` on completion and a checkbox
has no second occurrence. That is why `promote_task_line` takes no `repeat`.

## Mail, reading

Every mail tool talks to the mail service in process over its Unix socket.
None of them goes through `/api/mail/*`, which is same-origin gated for the
browser. When the service is down the answer is one refusal,
`the mail service is unavailable` with reason `mail_service_unavailable`, and
nothing of the underlying failure is in it. Every other refusal the service
coined keeps its own code in `reason`, so one code reads the same wherever an
agent meets it.

`mailbox` is one of the six system mailboxes (`inbox`, `all`, `sent`,
`starred`, `spam`, `trash`) and defaults to `inbox`. There are no custom
folders. `view` narrows a mailbox to `unread`, `attachments`, `lists` or
`people`. `limit` runs 1 to 50 and defaults to 25. A page is handed back by
passing its `nextCursor` as the next call's `cursor`.

No tool answers HTML. A message that arrived as HTML alone is answered with
its text: the service's own extraction when that already ran, and Brain's
own reading of the sanitized HTML for the one shape the service's extraction
misses.

`accountId`, `threadId` and `messageId` are checked against the client's own
id shapes before any of them reach it, so a malformed one is refused as
`invalid_account_id`, `invalid_thread_id` or `invalid_message_id`, naming the
field rather than arriving as a service refusal for a service that was never
asked. `search_mail`'s `query` is checked the same way: empty or over the
browser's own cap is `invalid_query`.

Reading mail writes no activity line. The log is what an agent changed, and a
log that recorded every read would bury the sends.

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `list_mail_accounts` | `brain:mail` | none | `{ accounts }`, each `accountId`, `address`, `displayName`, `provider`, `canSend`, and `sendBlockedReason` only when it cannot send | `module_off` |
| `list_mail_threads` | `brain:mail` | `accountId`, `mailbox?`, `view?`, `cursor?`, `limit?` | `{ threads, nextCursor, availability }`, threads newest first with subject, participants, last message time, unread, starred, size, list flag and category. `availability` says whether the mailbox itself answered or why it did not | `invalid_account_id`, `account not found`, and any other code the service coined, as its own sentence where one mail tool coined it for all of them and otherwise `the mail service refused this request`, with the code as the reason either way. `module_off` |
| `search_mail` | `brain:mail` | `query`, `accountId?`, `mailbox?`, `cursor?`, `limit?` | one account: `{ threads, nextCursor, availability, indexStatus, resultsTruncated }`. Every account: `{ threads, nextCursor, accounts }`, `accounts` holding each queried account's own `availability`, `indexStatus` and `resultsTruncated`, or `error` and `reason` for one that did not answer | `invalid_account_id`, `invalid_query`, `that cursor is not usable any more` (`stale_cursor`), plus the service's own codes. `module_off` |
| `get_mail_thread` | `brain:mail` | `accountId`, `threadId` | `{ thread, messages }`, each message's `messageId`, `from`, `to`, `cc`, `subject`, `sentAt`, `unread`, `snippet`, `hasAttachments` and `bodyCached` | `invalid_account_id`, `invalid_thread_id`, `thread not found`, plus the service's own codes. `module_off` |
| `read_mail_message` | `brain:mail` | `accountId`, `messageId`, `wait?` | `{ state, text?, attachments }`, each attachment's `attachmentId`, `filename`, `mimeType` and `bytes` | `invalid_account_id`, `invalid_message_id`, the service's own codes. `module_off` |

`sendBlockedReason` is Brain's own read of a `canSend: false`, because the
service reports sending as one boolean. `account_reauth_required` is the
account waiting to be reconnected, `smtp_not_configured` is an IMAP account
that was never given an SMTP endpoint, and `smtp_relay_unavailable` is
everything else, which today means an account whose relay this host cannot
reach. That last one is a fallback rather than a finding, so treat it as "the
service will not send from this account" and not as a diagnosis.

`availability`, on both `list_mail_threads` and `search_mail`, is what lets
an agent tell an empty `threads` array apart from a mailbox that has not
answered. `status: "available"` carries `windowTruncated`, and
`status: "unavailable"` carries a `reason` such as `mailbox_reauth_required`.
`search_mail` adds `indexStatus` (`building` or `ready`) and
`resultsTruncated`, the same two signals the browser shows as "Indexing" and
"Retrying later".

`search_mail` with no `accountId` runs the search on every connected account,
merges the results newest first with the thread id breaking a tie, and answers
one opaque cursor holding a cursor per account. `limit` is per account, so a
merged page can hold up to `limit` threads for each of them. An account the
previous page ran to the end is not asked again. A cursor naming an account
that is no longer connected is refused rather than silently narrowed, and a
cursor from a merged search is not a cursor a single-account search accepts.
One account failing does not fail the others: its page is skipped, its entry
in `accounts` carries `error` and `reason` instead of the completeness
signals, and the next call asks it again from the start.

`read_mail_message` records the body demand with the service first, because the
body cache drops a message outside the newest-Inbox cohort unless something is
holding it, and then polls for up to `wait` milliseconds (0 to 20000, 8000 by
default). It answers `state` rather than holding the call open. `not_requested`
and `fetching` both mean the body is not there yet and the caller should call
again, `transient` means the fetch failed and may succeed later, `permanent`
means it will not, and `ready` carries `text` and `attachments`. A letter that
brings the parser down or runs it out of time also answers `permanent`: the
service parses it four times at most for one call and does not retry on its
own, so only another call tries again.

## Mail, triage

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `update_mail_thread` | `brain:mail` | `accountId`, `threadId`, and exactly one of `read`, `starred`, `archive`, `trash`, `restore`, `spam` | `{ thread }`, the thread's row as it stands after the change | `invalid_account_id` and `invalid_thread_id`. `trash_is_true_only` and `restore_is_true_only` for a `false` that names no second thing either word could mean. `one change per call`, naming either the fields that arrived together or the six to pick from. `mail_thread_mutation_unsupported` when the service withholds them for that account, the same code the wire uses for the folderless case. `thread not found`, plus the service's own codes. `module_off` |

`trash` and `restore` take `true` and nothing else, because there is no second
thing either word could mean. `false` on either is refused rather than
accepted and ignored, naming the field and pointing at `restore: true` for the
agent that reached for `trash: false` to mean "take it out of the trash". The
other four take a boolean, so `read: false` puts a thread back to unread and
`archive: false` brings it back to the Inbox. "Move" is one of these six.
Brain has no custom folders, and this release adds none.

The one-change rule is Brain's own, checked before the mail service is called,
so the refusal names the fields the agent sent. It mirrors the PATCH the
service accepts, which counts its keys and turns down a second action.

`accountId` and `threadId` are checked against the same shapes the read tools
check, before anything else runs. A malformed id is refused here, naming the
field, rather than reaching the mail client or the activity log.

A `read: true` leaves the notification centre alone. It used to mark that
thread's own row read, from when the centre held one row per thread. The centre
holds one counted row now — "10 new messages", the owner's tally of what is
waiting for them — and an agent reading one thread inside it is not the owner
reading their mail. That row is answered by opening Mail, and by nothing else.

Every call writes one activity line with the account, the thread, which of the
six fields changed and the outcome. A refused call writes one too, so the
owner sees what was attempted.

## Mail, sending

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `send_mail` | `brain:mail:send` | `accountId`, `to`, `cc?`, `bcc?`, `subject`, `text`, `idempotencyKey`, `attachments?` as `[{ page, name }]` | `{ operationId, created, status }`. `created: false` means this key had already been sent and the first result is being replayed | `agent_sending_off` and `agent_settings_unreadable`, both naming Settings, Connections in the sentence. `invalid_account_id`. `to is empty`. `that is too many recipients` over 100 across the three fields. `that is not an address` naming the field and index, and `that address is listed twice` the same way. `that message is too long` and `that subject is too long`, each naming its cap. `that subject holds a control character`. `that message holds a null byte`. `possible_duplicate`, for a fresh key on a message an unknown send may already have sent. `account not found`. `cannot send from this account` with the blocked reason. `too many attachments`, `that is not an attachment name`, `page not found`, `that page does not hold that file`, `that file is gone`, `those attachments are too large`, `those attachments are too large for this account` for an IMAP account over the relay's own figure on a host that sends through the relay (10 MiB where the mail service sends directly), `that file cannot be sent`, `page_read_failed`, `attachment_read_failed`. Plus the service's own codes. A send that timed out is not refused: see the `state` unknown answer below. `module_off` |
| `reply_mail` | `brain:mail:send` | `accountId`, `threadId`, `messageId`, `replyAll?`, `text`, `idempotencyKey`, `attachments?` as `[{ page, name }]` | `{ operationId, created, status }`, the reply threaded by the service onto the message named | everything `send_mail` refuses, plus `invalid_thread_id`, `invalid_message_id`, `that message is not in that thread`, and `there is no one to reply to` when the message names this account and no one else. A `to`, `cc`, `bcc` or `subject` is an unknown argument and is refused by the schema. `module_off` |
| `get_mail_send_status` | `brain:mail:send` | `operationId`, `accountId?` | `{ operationId, status, threadId }`. `threadId` is the thread the Sent copy landed in, or `null`. A send the tool never got an answer for gets its Sent-row mark written here, against the account the operation itself names | `invalid_operation_id`, `invalid_account_id`, `mail_operation_account_mismatch`, `no send with that id`, the service's own codes. `module_off` |

The account is a parameter of every send and the agent picks it. There is no
allowlist of accounts an agent may write from: the gate is the scope, the
owner's toggle, and whether the account can send at all.

`idempotencyKey` is required and is the agent's own: 16 to 128 characters of
`A-Z`, `a-z`, `0-9`, `_` and `-`. A key outside that shape is an unknown
argument rather than a refusal, so the agent learns it from the tool
definition. Sending twice with one key replays the first result instead of
sending twice, and reusing a key for a different message is refused with
`mail_send_idempotency_conflict`.

`status` is the send state machine as it stands: `queued`, `sending`, `sent`,
`delivery_unknown` or `failed`. `threadId` on a status read stays `null` until
the provider has a Sent copy, and on an account with no Sent folder it stays
`null` for good.

A send whose answer never comes back is not a refusal. The mail service
enqueues the message durably before it delivers, so a request whose answer
was lost is as likely to have gone out as not. That is every failure raised
once the request had left this host: a timeout, a cancellation, a reply the
client could not validate, and a socket that died with the message already
written. It is also every failure the **service** raised after it had made the
message durable, which is the one case where the socket looks healthy from
Brain's side: the service answers those with `enqueued: true` beside the code
in its error body, and the tool reads that as unknown rather than as a
refusal. Only a failure before anything was sent stays a refusal, a
connection refused or a check Brain made itself. `send_mail` and `reply_mail`
answer

```json
{ "state": "unknown", "idempotencyKey": "...", "operationId": null, "retry": "same-key" }
```

with a sentence saying what to do. The one safe move is to ask again with the
**same** `idempotencyKey`: the service replays the first send rather than
making a second one, and answers its `operationId`, which
`get_mail_send_status` then reports on. A fresh key sends the message twice.
The activity line for that call reads `unknown`, so the owner's log
distinguishes a send that did not happen from one nobody knows about. The
answer carries no `error` and is not marked as one: only a failure the service
named is a refusal.

A fresh key on that same message is refused for ten minutes. Brain keeps the
fingerprint of an unknown send in memory, the account with the recipients, the
subject and the body, and answers `possible_duplicate` to a second send of the
same message under a different key, naming the key that can replay it. The
same key is never held up, because it is the retry the unknown answer asked
for, and a send that answers clears the memory. It is a guard rail on one
conversation's mistake rather than a durable record: a restart forgets it.

A send with no answer wrote no mark either, because the tool never learned an
operation id, so the Sent row has nothing to caption. `get_mail_send_status`
closes that: the first status call that finds the send accepted writes the mark
the send could not write for itself. A mark already there is left alone.

The account on that mark comes from the operation, not from the call. The
service's status answer carries the account the operation lives in, and that is
the one the mark names, so a caption never lands on a mailbox the send was not
made from. `accountId` stays an optional argument and is now a check rather
than the source: naming an account that is not the operation's is refused with
`mail_operation_account_mismatch` before anything is written.

Brain checks what it can before the mail service is called: the three id
shapes, the owner's toggle, an empty `to`, every address, a repeated address,
the recipient count, a control character in a subject, and the two body caps
(998 bytes of subject, 1 MiB of text). Each of those is a rule the mail client
applies a moment later, and checking twice is what lets the refusal name the
field instead of arriving as a request the service could not read. The ids come
first, so no activity line carries a string Brain never issued, and a line for
a malformed id names no target at all. The one round trip a refusal costs is
the account list, which is why it is the last check.

`reply_mail` derives its own recipients and the agent may not override them.
The tool reads the thread, finds the message by id, puts `Reply-To` over
`From`, drops this account's own addresses and the provider's equivalent forms
of them, and never guesses a Bcc. `replyAll: true` keeps the To and Cc roles of
the message being answered. The subject is the target's, prefixed `Re: ` unless
it already answers. An agent that wants different recipients sends a new
message.

Every message an agent sends is marked as one. The send carries
`origin: "mcp"`, which is what earns it the `X-Brain-Agent: mcp` header in the
outbound MIME. One activity line is written with the account, the operation
and the outcome, and one mark is kept in the state directory so the Sent row
can say which app wrote it. The mark holds the operation id, the account, the
app's name and the thread once it is known, and nothing about what was
written. None of this is visible to the recipient.

Two toggles in Settings, Connections govern the pair. "Let agents send mail" is
on by default. With it off, `send_mail` and `reply_mail` answer
`agent_sending_off`, whose sentence says to turn it on in Settings,
Connections, before the mail client is built, and reading mail is unaffected. "Tell recipients when an
agent writes" is off by default. With it on, the outgoing message carries one
plain last line, `Sent by an agent through Brain.`. `get_mail_send_status` is a
read and neither toggle gates it: a send already made can always be asked
about.

The kill switch fails closed. A settings file this process cannot read or make
sense of refuses both write tools, naming Settings, Connections, where saving
either toggle rewrites the file. A file nobody has written yet is the first
run, not a fault, and the documented defaults are the answer.

Outgoing attachments come from a page's own files and from nowhere else. Each
is named by the page and by the file's own name in that page's Markdown, the
part after `/_attachments-v2/`, and never by a path. A name holding a slash, a
`..` or a space is refused as a name before anything is read. Brain then reads
the page, and a file the body does not show is refused even when the file
exists, because a page id the agent can read would otherwise be a key to every
file in the notes folder. What an agent can send is what the note it named
already shows, which is what a person could forward by opening that note.

Ten files and 10 MiB of them are the limits for one message from a Gmail
account, and from an IMAP account on a host whose mail service sends SMTP
directly. An IMAP account's limit is 1 MiB where its SMTP session leaves
through the relay, whose tunnel carries 2 MiB of finished message while base64
turns a megabyte of files into 1.37 MiB of it. Which of the two applies is the
mail service's to say, not the account's: Brain asks the service which
transport it composed (`sendTransport` in its health answer) when an IMAP
account's message carries files, and a service that does not answer, or does
not say, is read as the relay. `list_mail_accounts` reports which kind each
account is, under `provider`. A set above the account's own figure is refused
with `those attachments are too large for this account`, naming both numbers,
and it is refused in Brain before the mail service is asked to send anything.

Each file is read against what is left of that budget and the total is summed
as it goes, so a set over the cap is turned down before a single byte is
encoded and a file above the budget is turned down without being read at all. The bytes reach the
message through the note store, the one module that touches the notes
filesystem, and never through a temporary file. A file's type is the one its
name records, and a type a MIME header cannot carry is refused with that as
the reason.

One message with files goes out at a time. An attachment costs about six
times its own size in memory while it is on its way, counting the file, its
base64, the JSON of the whole request and the buffer of that, and the mail
service builds one message at a time anyway. So a second call carrying files
waits for the
first to answer before it reads a byte, rather than holding its own encoded
copy for the length of somebody else's send. It waits, it is never refused,
and a message with no files is not held up at all.

A failure in the notes folder is answered as one. A page that cannot be read
answers `page_read_failed`, the same code `save_mail_attachment` uses for the
same failure, and a file that changed while it was being read answers
`attachment_read_failed`, each with the mail service untouched and the same
code in the activity line, so the owner's log never names a subsystem that was
not involved.

The activity line for a send with files names how many there were and the
names the store minted for them. Those names are the store's own, not a
filename a person chose, so the line says which file left the notes folder
without saying anything about what is in it. A line has room for about two or
three names before it is cut, and a cut is marked.

## Mail, an attachment into a note

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `save_mail_attachment` | `brain:mail` and `brain:write` | `accountId`, `attachmentId`, `page`, `append?` | `{ url, name, size, type, lineAdded }`, the saved file as the note store named it, and whether this call put a line on the page | `invalid_account_id`, `invalid_attachment_id` and `invalid_page_id`, the codes its sibling mail tools use. `page not found`, before anything is downloaded, and `page_read_failed` for a notes folder that could not answer, in Brain's own words rather than the store's. `that file is too large for a note`, naming the cap. `that file cannot be saved into a note`, naming the executable extension. Whatever the note store refuses the file for, in its own words with its own code (`blocked_mime`, `mime_mismatch`, `too_large`). Plus the service's own codes. `store_failed`. `module_off` |

It is the one mail tool that writes a note, so it asks for `brain:write`
beside `brain:mail`. A grant that reads mail and cannot edit notes is refused
before the mail client is built.

The page is read before the download. A mistyped page id is the common case
and costs one file read to answer, where answering it afterwards costs a whole
file over the socket and leaves one nothing links. The append keeps its own
not-found branch for the page deleted in between: that one answers
`page_not_found` and its sentence names the url the file was saved at. With `append` false there is no line to
write, so the page is not read at all.

Two caps apply and the smaller one wins. The mail service hands out no more
than 40 MiB from a mailbox, the notes folder takes no more than 25 MiB, and
the download is bounded to the smaller number as it is read: a file over the
cap is abandoned part-way rather than held whole in memory and then turned
down. The note store checks the rest, the same checks an upload from the
browser meets: the blocked types, and the first bytes against the type the
file claims.

One check is this path's own, and the owner's own uploads do not meet it. A
file whose stored name would end `.exe`, `.dll`, `.com`, `.scr`, `.bat`,
`.cmd`, `.ps1`, `.msi`, `.jar`, `.sh`, `.app`, `.dmg`, `.pkg`, `.vbs`, `.lnk` or `.hta` is refused,
whatever type the message claimed for it. A person dragging an installer into
their own note chose both the bytes and the name. Here a remote sender chose
both and an agent decided to keep them, and that is the difference the rule is
about. The list lives in `lib/attachments.ts` beside the MIME lists.

The file is named from the message's own `Content-Disposition`, the RFC 5987
form first. The client refuses a malformed or oversized header before this
tool sees it, and the name is bounded again here at 255 bytes. The store keeps
it as display metadata only and names the file on disk by the sha256 of its
bytes.

With `append` true, the default, one Markdown line is added to the page: an
image is shown, anything else is linked. The filename is escaped into the
link's label, because it is the sender's prose and an unescaped bracket in it
would close the link early. The page's `updatedBy` becomes `claude`, as with
every MCP write. With `append` false nothing is written to the page, and a
file no page links is collected by the attachment sweep a day later, so an
agent that passes it has to write its own line.

`lineAdded` says whether this call put a line on the page. It is `false` with
`append` false, and `false` when the page already carried the exact line: the
body is read again immediately before the append, and a line already there is
not added a second time.

The naming is the other half of that, and the two together are what
`idempotentHint` claims. `saveAttachment` names a file by the sha256 of its
bytes, so saving one attachment twice is one file under one url and therefore
one line, which is the line the guard finds. An agent that retries a call it
already made gets the same url back and leaves the page as it was. One window
is still open: the read and the append are two store mutations, so two saves
racing inside it can both append.

One activity line per call names the account, the attachment and the page,
never the filename.

## Notion import

The nine `notion_*` tools are one guarded protocol, not nine independent
calls. They are declared against `brain:import` and are described in
`lib/notion/mcp.ts` and `docs/notion-import.md`. Every one of them refuses a
stale reservation token or a concurrent edit with a `code` the importer
branches on, and none of them retries at the root.

| Tool | Scope | Inputs | Answers | Refuses |
| --- | --- | --- | --- | --- |
| `notion_find_page` | `brain:import` | `notionId`, `reservationToken?` | the Brain page for that Notion id, its import baseline, its lease, and whether the supplied token owns it | the import conflict codes |
| `notion_inspect_candidate` | `brain:import` | `pageId` | one candidate's rev, placement and redacted Notion binding state | the import conflict codes |
| `notion_adopt_page` | `brain:import` | `pageId`, `notionId`, `sourceHash`, `conversionHash`, `expectedRev`, `expectedParentId`, `expectedBeforeId` | the bound page, its content and hierarchy unchanged | `rev conflict`, `Brain page not found`, the import conflict codes |
| `notion_reserve_page` | `brain:import` | `notionId`, `sourceHash`, `parentId`, `beforeId`, `title`, `reservationToken`, and the optional `conversionHash`, `icon`, `cover`, `acknowledgedAbort` | the reservation | `parent not found` and `next sibling not found`, both saying the page was not reserved, plus the import conflict codes |
| `notion_upload_attachment` | `brain:import` | `notionId`, `sourceHash`, `expectedSha256`, `reservationToken`, `originalName`, `mimeType`, `dataBase64` | the stored attachment's url and hash | a payload whose base64 does not decode exactly, and the import conflict codes |
| `notion_verify_attachment` | `brain:import` | `notionId`, `sourceHash`, `reservationToken`, `url` | the staged attachment's hash | the import conflict codes |
| `notion_verify_finalized_attachment` | `brain:import` | `notionId`, `sourceHash`, `conversionHash`, `url` | the permanent attachment's hash | the import conflict codes |
| `notion_finalize_page` | `brain:import` | `notionId`, `sourceHash`, `conversionHash`, `reservationToken`, `markdown`, and the optional `title`, `icon`, `cover`, `collection`, `collectionRow` | the finalized page | a stale token, a concurrent edit, and the import conflict codes |
| `notion_abort_page` | `brain:import` | `notionId`, `sourceHash`, `reservationToken` | the released reservation, the current page body untouched | the import conflict codes |

## Not offered

Four things an agent will look for and will not find. Each is a decision, not
a gap.

- **No account creation, editing or removal.** Adding a mail account means
  handling a password or an OAuth flow, and that is the owner's own screen.
- **No purge and no empty trash.** A page or a thread in the trash stays there
  until the person empties it. Deletion through MCP is always recoverable.
- **No turning sharing on.** `update_meta` accepts `public: false` and refuses
  `public: true` with `share_disclosure_required`. Publishing a page is the
  owner's decision, taken after seeing what it discloses.
- **No HTML.** Text bodies only, in and out. HTML never crosses an MCP
  boundary in either direction.

There are no draft tools either, and that one is a gap rather than a decision.
See below.

## Activity

Brain keeps an append-only log of what a connection did, capped at 2000 lines
and at 512 KiB, whichever a line reaches first. A line holds the time, the
app's name the owner approved, the tool, the ids it touched, which field
changed on a triage or a task write and an outcome code. There is no field a
subject, an address, a body or a title can enter through, an outcome is
reduced to letters, digits and the punctuation an id or a hostname needs, and
every other field is bounded on its own: a caller that hands over an id far
past its real shape gets that field back cut and marked rather than the whole
line, so one call cannot spend the log's budget on itself.

The log lives in the MCP state directory (`BRAIN_MCP_STATE_DIR`,
`/var/lib/brain/mcp` in production), beside the owner's agent toggles and the
marks that caption a Sent row an agent wrote. None of it is in the notes
folder, in git or in a portable archive.

Settings, Connections shows the last fifty lines, newest first, with a Clear
action beside the two toggles.

**The six page writes are in the log too**, with the page's id, the tool's own
mutation token as `change` (`markdown`, `append`, `create`, `move`, `delete`,
and for `update_meta` the field names its patch carried) and the same outcome
codes. A rewritten note is the change an owner most wants to see a record of.
The `notion_*` import family is still out: it keeps its own ledger, and one
import would fill the list it is meant to be read from.

**A successful mutation also rings the owner's bell.** The same call that
writes the line produces one `agent-action` row in the notification centre,
titled with the app's name and a verb: "Claude sent a message", "Claude
completed a task", "Claude archived a thread". A refusal produces none, a read
produces none, and the `notion_*` family and `connection_check` are excluded by
name. The row's body is a task or note title read out of the owner's own store
where the call already had one; nothing an agent wrote reaches it, because the
line it comes from has no field prose can enter through. Pressing the row opens
the task, the note or the thread. A burst of the same thing inside five minutes of
the first one is one row with a count rather than one row each, so an agent
working through a mailbox does not push a day of reminders out of the centre. There is no push
for any of it: push stays the phone's signal for reminders. The log itself
never folds, so Connections still shows one line per call.
`docs/notifications.md` has the rest.

## Known gaps

Five things this release ships without, each of them known.

- **A write is logged and a read is not.** Every triage, send, attachment save,
  task write and page write leaves a line, refusals included. No read of any
  kind leaves one, `get_mail_send_status` included. An owner scanning
  Connections sees what an agent changed, never what it looked at.
- **An agent's reply can make the bell count a letter twice.** The mail poll
  counts a thread when something in it is unread, and a reply an agent wrote
  into a thread that still holds an older unread message passes that gate. The
  count then includes a letter the owner has in a sense already had. It names
  nobody — the row is "10 new messages" — so what the hole costs now is one on
  a number rather than a stranger's name in the bell. The exact gate lives in
  the mail service, so this is a hole the agent path widened rather than made.
- **A Sent row from an IMAP account never gets its caption.**
  `MailSendOperation.threadId` fills only on an accepted provider delivery,
  which today means Gmail. First-party SMTP issues no provider ids, so the
  mark has no thread to join on and the row reads as any other. The
  `X-Brain-Agent: mcp` header and the activity line are still there.
- **`sendBlockedReason` has three answers and the service has one boolean.**
  Brain derives the reason from what it can see, so a fourth cause the service
  knows about reads as `smtp_relay_unavailable`. A field on the wire is the
  honest fix.
- **A draft carries no attachments, so there are no draft tools.** The service
  refuses a draft that holds one, in `createDraft` and again in
  `draftMatchesSubmission`. MCP sends directly and never touches a draft, so
  nothing here is blocked by it, and an agent that wanted to leave a message
  for the owner to check cannot.
