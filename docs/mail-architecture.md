# Brain Mail: service boundary and safety contract

- Status: accepted design gate plus repository-staged production candidate
- Date: 2026-07-20
- Scope: custom-domain IMAP and SMTP, including Gmail-compatible accounts but not limited to Gmail

Implementation status (2026-07-20): the account-connect and local
multi-account slices are staged in the repository, but are not installed or
enabled in production. The service supports up to seven custom-domain IMAP
accounts through a redacted `/v2/accounts` API, encrypted per-account
credentials in `local.sqlite3`, verified TLS/STARTTLS provisioning, scoped
disconnect, and the Brain Settings and `/mail` surfaces. A legacy encrypted
`account.v1.json` is migrated transactionally on first start.

The Gmail path now includes OAuth plumbing, bounded initial and history sync,
per-account message caches, list/reader APIs, system mailbox actions,
compose/reply, a durable idempotent outbox, Gmail API send, serialized
background refresh, isolated MIME parsing, sanitized text/HTML rendering, and
private streamed attachment downloads. This remains repository and test
evidence for the new content path until the exact production artifact and a
read-only live mailbox canary pass.

The first custom-domain receive slice is also repository-staged. It connects
through the same trusted, encrypted account binding and verified TLS session,
then publishes Inbox metadata for at most the newest 200 messages in bounded
pages of 20. Its cache identity is `(accountId, Inbox, UIDVALIDITY, UID)` and
each IMAP message is deliberately represented as one Brain thread until
conversation grouping is implemented. A rebuild page that was asked for and
not read (the session's deadline closed it, or the server failed it) is asked
for again at half its width, down to one message, and stays narrow until the
range that failed has been read. A single message that still cannot be read
is asked for without BODYSTRUCTURE and the list headers, and then for UID,
flags, date and size alone, so a letter the server cannot describe within a
session is cached without its attachment mark and list category, or without
sender and subject, and never holds the rebuild or is passed over. The retry
state is in memory, as the Sent scan's is. New UIDs are polled incrementally;
UIDVALIDITY changes, definite expunges, and the tenth incremental poll rebuild
the bounded snapshot. Message bodies, inline images, attachments, and cached
remote images now reach the reader through the same isolated content pipeline
the Gmail path uses: the content coordinator records a demand when the owner
opens a message (and for the newest three Inbox messages on the background
schedule), a provider-neutral IMAP content source opens one bounded read-only
session through the same `ImapFlowReadSessionFactory` that metadata sync
uses, verifies that the mailbox UIDVALIDITY still matches the cached
`(UIDVALIDITY, UID)` identity, streams `BODY.PEEK[]` in literal-sized slices
straight into the staged incoming blob under the 40 MiB raw cap and the lease
deadline, and closes the session before the blob is handed to the isolated
MIME parser. A UIDVALIDITY change or vanished UID is a permanent content
failure, an authentication or binding failure surfaces as reauthentication
required, and transport failures stay transient. The fetch is flag-neutral, the
password never leaves the session factory, and no new egress host is involved
because the account's IMAP endpoint was already allowed for sync.

Thread mutations now run on the same session factory. Marking read or starred
is a `UID STORE` of `\Seen` or `\Flagged` on a writable Inbox lock; archive,
trash and junk are a `UID MOVE` (RFC 6851), and each has its inverse back into
the Inbox. Because one IMAP message is one Brain thread, a thread mutation
touches exactly one message.

**A server that does not advertise `MOVE` is refused, not emulated.** ImapFlow
emulates a missing MOVE with COPY, `\Deleted` and EXPUNGE, and returns the
COPY's result whatever the delete did — so an archive can be reported as done
with the message still in the Inbox. The EXPUNGE is the worse half: ImapFlow
picks `UID EXPUNGE` only where UIDPLUS is advertised, and a host with neither
MOVE nor UIDPLUS is the same generation of host, so the emulation sends a bare
EXPUNGE, which removes every `\Deleted` message in the Inbox rather than the one
being moved. Mail another client flagged and never expunged would go with it.
The adapter therefore reads `capabilities` off the session and refuses the
relocation with `mail_provider_mutation_unsupported` when MOVE is absent.
Flags are unaffected — a STORE happens where the message already is.

**A MOVE the server answers NO to is the same refusal.** LIST named the folder
and the server still would not put a message in it — its layout or its ACLs,
as true on the next press as on this one — so ImapFlow's `false` maps to
`mail_provider_mutation_unsupported` rather than to a retryable
`mail_provider_unavailable`, which is kept for a session that died under the
command with no answer at all. Flags read the SELECT response before a STORE
is sent: a mailbox the server opened READ-ONLY, or a PERMANENTFLAGS set that
admits neither the flag nor `\*`, is refused with the same code before
anything goes on the wire. ImapFlow would return `false` without sending the
STORE, and that used to read as an outage with a "Try again" that could never
succeed. Removing a flag is always sent, as ImapFlow sends it: clearing what
the server never kept is harmless.

The destination mailbox is discovered, never assumed. `LIST` carries the
SPECIAL-USE and XLIST attributes among each entry's own flags, and only those
flags are read as the server's word. ImapFlow also hands every entry a
`specialUse` of its own, and where no folder carries the flag that is a guess
from the folder's leaf name: some ninety localized names, at any depth, the
first that matches. Until 0.20.3 the attribute tier read that field, so on a
server that states no attribute a `Projects/Acme/Archive` was the archive and
a `Projects/Acme/Trash` the trash; `ImapMailboxDescriptor` no longer has the
field. For an account whose folder was found that way the role now goes
through the name tier below: the same folder when it sits at the root or
directly under the Inbox, alone, under a name the tier knows; a new `Archive`
at the root when the archive does not; and a refusal for trash or junk that do
not. The names are not what was lost: the trash, junk and sent tiers hold the
words ImapFlow's own list holds for them (forty-one, thirty-one and
ninety-eight, `Gelöschte Elemente`, `Удаленные`, `Courrier indésirable` and
`Éléments envoyés` among them), so a localized folder at the root resolves as
it did. What no longer resolves is a folder named for its role deeper than
that, and one of two that answer. A name is compared composed, lowercased and
trimmed, without the left-to-right marks and without the combining dot a
Turkish capital `İ` leaves when it is lowercased, so `Envoyés` listed with a
combining accent and `SİLİNMİŞ ÖĞELER` both resolve. Some words on those lists
are ordinary ones, `Bin`, `Deleted` and `Lasa` among them, and a root folder the
owner made under one counts as the role: beside a folder that really is the
role it makes two that answer and the role is refused, and alone, or beside a
folder whose name no list holds (`Papierkorb` and `Bin` resolve to `Bin`), it
is taken, as ImapFlow took it in 0.20.2. That is accepted. The role is resolved in
tiers: `\Archive`, then a mailbox named `Archive` or `Archives`, then
`\All` and XLIST's `\AllMail`, then `All Mail`; `\Trash` then a trash name;
`\Junk` and XLIST's `\Spam` then a junk name; `\Sent` then a sent name. A name
counts only at
the account root or directly under the Inbox, where a mail client creates such
a folder — a `Projects/2019/Archive` is a folder about something else, and
without the depth rule it wins the tier and receives mail the reader archived. Unselectable
mailboxes and the Inbox itself are never candidates, two folders answering to
one name are a refusal rather than a choice, so the answer does not depend on
LIST order. The archive's name tier also knows the word mail clients use in
the languages they ship (`Архив`, `Archiv`, `Archivo`, `Archivio`, `Arquivo`,
`Archiwum` and a few more): a server that lists over XLIST has no `\Archive`
attribute to give, names the folder in the account's language, and refuses a
CREATE of `Archive` beside it, so the name is the only thing that finds it.
The copy of a sent letter is appended to the folder the same reading finds
(`locateSentPath` in
[`imap-sent-copy.ts`](../lib/mail/service/imap-sent-copy.ts)), with a folder
literally named `Sent` at the root as its last resort; until 0.20.3 it read
ImapFlow's guess, and the copy could land in a project folder called Sent. That
guess settles one case still. When two folders at the root or under the Inbox
answer to a Sent name (`Sent Items` and `Sent Messages`), the copy goes to the
one of the two ImapFlow picks, the first path in alphabetical order, where
0.20.2 filed it, and a pick outside the two is not taken. The scan reads
neither. A server that keeps its folders under a namespace prefix other than
the Inbox (`Mail/Sent`) and states no `\Sent` gets no copy filed, as the
lookup answers `sent_mailbox_missing`. That residual is accepted. A server
that advertises nothing and names nothing has no mailbox for that role, and the
mutation is refused with `mail_provider_mutation_unsupported` — a 409, not a
retryable 503, because retrying cannot conjure a folder. Nothing is moved on a
refusal. The archive role is the one exception: a server that lists no archive
mailbox gets one, `Archive` at the account root, or `INBOX.Archive` where the
listed trash, junk, sent and drafts all sit under the Inbox with that
delimiter, created and subscribed once per adapter, with ALREADYEXISTS counted
as success and any other refusal as the same 409. LIST is then asked again and
the role resolved from its answer. Trash and junk are never invented. LIST's
answer, and with it a refusal and the spent CREATE, is trusted for ten minutes;
after that the next action asks again, so a folder the owner makes in another
client is found without restarting the service.

One code, seven refusals, and the journal says which. The 409 alone could not:
`mail_provider_mutation_unsupported` is raised from six places in the adapter,
and an operator reading `mail_request_failed` saw the same line for all of
them. The error now carries a `reason`, a stable code the record keeps and the
body never does — `role_refused_cached` (LIST already answered no for this
account and no session was opened), `move_answered_no` (the server said NO to
the MOVE), `no_mailbox_for_role` (LIST names nothing for the role and nothing
will be invented: trash, junk, or an archive whose one CREATE is spent),
`archive_create_refused` (the CREATE was sent and the server declined it),
`move_capability_missing`, `mailbox_read_only`, `flag_not_permanent`. The
other half of the diagnosis is whether the CREATE ran at all, so sending one
writes `mail_imap_archive_create` with the account and a `reason` of
`created`, `already_there` or `refused`, once per adapter, when the server
answers; a socket that closed under the CREATE writes nothing, because
nothing is known.

A MOVE changes the message's UID. The adapter stores the destination folder,
UIDVALIDITY and UID in the account cache and keeps the Brain thread id stable
across the move. The destination UID comes from UIDPLUS `COPYUID` when the server offers
it and from a Message-ID `SEARCH` in the destination when it does not — and
that search must return exactly one hit. A Message-ID is not unique inside a
mailbox, and returning the wrong copy means the next undo puts a different
message back in the Inbox, so 0 or 2+ hits leave the thread with no handle.

Once recorded, the destination survives a service restart. Undo validates the
folder generation before moving the message back. A move made on an older
release may have no recorded destination. If the provider cannot identify the
message uniquely, Brain reports a stale reference and reconciles the listing.

Each single mutation opens its own bounded session. A section Done does not:
it is one batch per account (below), and on this adapter a batch is one
session. The Inbox is opened once and its messages fetched once, `\Seen` is
stored in one `UID STORE` on the unseen ones that were unread at the press,
and all of them leave in one `UID MOVE` to the archive the single archive
would use, found, created and refused by the same rules (a server with no
archive and a spent or refused CREATE answers the whole batch 409 before
anything is stored). A thread whose Inbox UIDVALIDITY changed under it answers
`stale` and is not moved. The flag goes first because the MOVE changes every
UID; one IMAP message is one thread, so no thread can get new mail between
the two. A MOVE the server refuses, or one that throws, takes the flag back
with a `UID STORE -FLAGS` on the same session, so the refusal leaves the mail
where it was, unread. If the session itself dies under the MOVE that STORE
cannot be sent either: the server may then hold the mail in the Inbox marked
read with no answer to say so, and the batch reports every thread failed, so
the rows come back unread in the column while the server has them read. That
is accepted; the next sync shows the server's truth. Once the MOVE has
answered, a failure later in the session (a socket closed under a Message-ID
search or the logout, the session's deadline on its way out) no longer
reports the batch failed: every moved thread answers `done`, with the handle
`COPYUID` gave where it gave one. With UIDPLUS, a message `COPYUID` does not
name did not move and answers `stale`; without it each moved message is
looked for by Message-ID in the same session, as a single archive does, and
one that cannot be found is reported where it went with no handle for an
undo. Only threads the adapter has not moved ride the batch; one it relocated
earlier goes the per-thread way in the same request. Fifteen threads were
thirty logins; they are one. Nothing is sent until the press's
nine second undo window has closed, and then the run goes out in the
background, under no lock; a thread whose answer shows new mail costs one or
two more sessions to take the archive (and the read flag) back.

**Batch archive.** `POST /v1/threads/batch` with `{ accountId, threads:
[{ threadId, messageCount, lastMessageAt, unread }], archive: true, read?:
true }`, one to fifty distinct threads each with what the press saw of it, is
a section Done for one account; archive-with-optional-read is the only shape
it has, any other body is `400 mail_request_invalid`, and its body bound is
`maxThreadBatchBodyBytes` (24 KiB, fifty of the longest ids with their press
fit in some 17). **The press is the measure.** A thread whose cached copy
already has more messages, or a newer one, than the press saw is not sent to
the provider at all and answers `renewed` with the cached copy: Gmail's batch
names the messages the cache holds, and a reply the background sync cached
after the press would otherwise be archived and marked read before anyone saw
it. Fewer messages is a letter deleted elsewhere and not new mail. The read
flag goes only on a thread unread at the press. The service takes the
account's mutation gate once for the whole batch, uses the provider's own
batch where it has one, takes what that leaves (a thread the cache cannot
name every message of, one the IMAP adapter has moved) through the per-thread
path inside the same request, and writes one `mutation` change record at the
end when a mutation or reconciliation changes the snapshot. Per thread on that path the order is archive,
read back, the read flag only where the read back shows no mail the press did
not see, then a second read back. A thread whose read back shows new mail the
press did not see is put back in the Inbox in the same request (the read flag
taken off first if it went on) and answers `renewed`; on Gmail's batch path
such a thread is still in the Inbox, since the new message was never named,
and answers `renewed` as it stands. Only if the put-back fails is the thread
answered `done` with the new mail in it, for Brain's take-back. The answer is
`{ apiVersion: 1, results: [{ threadId, status: "done", thread, markedRead } |
{ threadId, status: "renewed", thread } | { threadId, status: "stale" } |
{ threadId, status: "failed", errorCode }] }` in the order the threads were
sent, `200` whenever the request itself was valid.
Clients that send `x-brain-mail-batch-outcome: 2` can also receive
`{ threadId, status: "already_outside" }` when the provider confirms absence
or returns the thread outside the Inbox. Older clients receive `stale`.
The header travels across both HTTP hops and the request body stays the same.
An IMAP mailbox that changes UIDVALIDITY discards the old handle and reports
`stale`, since the letter can still exist under a new UID. Confirmed changes
are applied to the readable snapshot and existing copies in a pending rebuild.
`errorCode` is the code a single mutation's error body would carry
(`mail_sync_unavailable`, `mail_sync_rate_limited`,
`mail_account_reauth_required`, `mail_thread_mutation_unsupported`), and
`request_deadline_exceeded` for a thread the provider deadline (ten seconds)
left unreached: the batch stops starting threads there and reports the rest,
so a batch cut short never comes back as a 5xx with the half that landed
unsaid. An account that cannot archive at all answers the existing `409
mail_thread_mutation_unsupported`, and only before anything moved. The
new-senders screen annotates every `done` and `renewed` thread as it
annotates one archived alone. Brain proxies the same shape at `POST
/api/mail/threads/batch` (same origin, JSON, the same body bound), and the
Done queue sends one such request per account and fifty threads, with
`keepalive`. At `pagehide` the batches still unsent go at once, capped at 48
KiB of body together because every `keepalive` request on a page shares one
64 KiB quota; what is past the cap stays in the Inbox. The MCP tool
`update_mail_thread` stays a single-thread mutation.

On Gmail the batch is a fixed number of calls whatever its size. One
`users.messages.batchModify` takes INBOX off every message id the cache holds
for those threads (at most a thousand ids a call, never splitting a thread),
and one read of `users.history.list` from the cache's cursor, asking only for
messages added or deleted, says which threads got a message the cache did not
name or lost one; only those are read back with `threads.get`, and one the
log named whose read back fails answers `failed` and gets no read flag. A
second batchModify takes UNREAD off the unread cached messages of the threads
to be marked read that got nothing new, and a second history read catches a
reply that landed in between. Naming messages is what makes it safe: a reply that arrives after
the cache was read is not among the ids, so it stays in the Inbox and unread.
The cache then applies the confirmed change to those rows itself
(`applyBatchArchive`) instead of a read per thread, and the next sync pass
reads the threads as Gmail has them. Fifteen threads cost four calls where the
per-thread path cost sixty. A cache with no cursor, a thread whose rows do not
add up to its count, or a first batchModify Gmail refuses (an id deleted since)
hands those threads to the per-thread path; a change log that is gone or
longer than four pages is replaced by a `threads.get` per thread, and one that
cannot be read at all leaves the archive standing without the read flag.

`mailboxes` stays Inbox-only for custom-domain accounts. The mutations move
mail out of the Inbox; giving those folders somewhere to be browsed is a
separate slice. This has no production or provider canary claim yet. See
[`mail-account-connect-operations.md`](./mail-account-connect-operations.md)
and [`gmail-oauth.md`](./gmail-oauth.md).

The account-local outbox database also carries an active provider-neutral
draft API foundation. Private Unix-socket routes support create, list, read,
patch, delete, and atomic draft send, with a same-origin Next.js bridge for the
Brain client. There is still no provider Drafts-folder sync and no attachment
writer in this slice: `MailSendInput` carries no attachment list and the draft
API stores none. Existing direct `/v1/send` behavior
is unchanged.

## 1. Product constraint

Brain Mail must accept ordinary custom-domain mailboxes. A provider-specific Gmail client does not meet the product request. The first complete slice therefore uses the standard protocols:

- IMAP for mailbox listing, message sync, flags, and Sent copy storage
- SMTP Submission for outgoing messages
- A provider-neutral core so provider quirks stay inside adapters

The reader keeps the Brain rule that text is the main interface. Mail bodies and attachments do not become Brain notes automatically. They are not written into the notes Git repository. A later explicit `Save to Brain` action can create a normal note through `lib/store`.

### Reply and forward contract

- Reply and Reply All are derived from the latest message. A bounded, valid
  `Reply-To` mailbox list takes precedence over `From`; malformed optional
  values fall back to `From` instead of blocking mailbox sync. The active
  account and provider-equivalent forms of its verified primary address are
  excluded. Other recipients are deduplicated across To and Cc only by exact,
  case-insensitive mailbox address. Brain never guesses that an unrelated
  custom address is a self alias. Bcc is never inferred.
- Both reply actions submit the existing provider message ID. The Mail service,
  not the browser, resolves and owns `In-Reply-To`, `References`, and the
  provider thread ID.
- Forward is a new non-threaded compose operation. It includes only bounded,
  inert plain-text context from the latest message; it does not reuse the
  provider thread ID.
- Outbound attachments are not implemented in this slice. A forward with
  original attachments says so in the composer and does not claim or imply
  that those files will be sent.

The `replyTo` response field is an additive rollout. Deploy the Brain
frontend/proxy first: the new decoder accepts both legacy responses without
`replyTo` and current responses with it. Restart the Mail service only after
that version is serving. For rollback, reverse the order: restore the legacy
Mail service before restoring the legacy Brain frontend/proxy. This prevents
the older exact response decoder from rejecting a newer message payload.

The original PR0 shipped contracts only. Later repository-staged slices now
include the service, storage, account UI, and the bounded Gmail client described
above. None of those slices changes production until the separate rollout gate
passes.

## 2. Decisions

| Area | PR0 decision |
| --- | --- |
| Account support | Standard IMAP plus SMTP Submission, not Gmail-only |
| Process boundary | An isolated `brain-mail` service, reached only through a root/systemd-owned Unix socket restricted to one Brain client group |
| Credentials | Opaque secret and transport-binding references in core state. Secret bytes exist only inside the isolated protocol-adapter edge |
| Protocol auth | IMAP and SMTP keep separate usernames and opaque credential references |
| Sync identity | `(accountId, mailboxId, UIDVALIDITY, UID)` |
| Sync commit | Fetched rows and the resume cursor commit atomically. Publish a generation only after a complete sync |
| Send guarantee | At-most-one automatic SMTP handoff after delivery becomes possible |
| SMTP ambiguity | Enter `delivery_unknown`. Never retry automatically |
| Partial SMTP delivery | Persist every accepted and rejected recipient. Never retry the original envelope |
| Sent folder | SMTP acceptance and IMAP APPEND are separate durable states |
| SMTP egress | Brain owns SMTP and end-to-end TLS. Direct submission from the host, behind `BRAIN_MAIL_SMTP_DIRECT_ENABLED=1`, is the primary transport. Cloudflare may relay authenticated raw bytes only, as the alternative behind its own flag. Never both at once |
| Storage | Separate local durable state from reconstructible cache state |
| HTML | Sanitized, remote content blocked, sandboxed, strict CSP |
| Attachments | Download by default. Only verified CID raster images may render inline |
| Sender-icon egress | Deliberate, documented exception: the Brain app, never the mail service, may resolve DNS and open TLS to a sender's own domain to fetch its `/favicon.ico`, server-side and SSRF-guarded, cached on disk under an LRU cap. Sender domains are the only data that leaves; message content, addresses, and subjects never do |
| Capacity | Separate receive, 17 MiB send, relay-frame, parser, connection, queue, cache, temp, WAL, and process limits sized for a handful of accounts on a small host shared with the rest of Brain |
| PR0 dependencies | None added |

## 3. Build versus buy

The implementation keeps protocol code behind Brain-owned ports:

- [ImapFlow](https://imapflow.com/) for IMAP sync and raw-message fetch
- a narrow first-party IMAP APPEND adapter, because ImapFlow exposes no documented callback after the literal continuation and before the first literal byte
- a narrow first-party SMTP protocol adapter over a Brain-owned byte transport
- Node's public [`node:net`](https://nodejs.org/api/net.html) and [`node:tls`](https://nodejs.org/api/tls.html) APIs for direct egress where the host permits it
- an authenticated Cloudflare WebSocket-to-TCP byte relay for SMTP egress from DigitalOcean
- only the streaming [MailParser](https://nodemailer.com/extras/mailparser) part of Nodemailer for MIME parsing
- [parse5](https://parse5.js.org/) to rebuild each message as the tree a
  browser builds from it, and
  [htmlparser2](https://github.com/fb55/htmlparser2) for the event-based
  allowlist sanitizer that reads that tree. While parse5 builds, every
  element, comment and text node counts against the sanitizer's node budget,
  no element carries more than 256 attributes and nothing nests deeper than
  512 levels. parse5 finds a duplicate attribute in constant time (from
  8.1.1; earlier versions needed a patch), so the work is proportional to the length
  of the message: the worst message at the 1 MiB limit takes about half a
  second of CPU, and the Mail worker never constructs an unbounded DOM
- Node 22's built-in [`node:sqlite`](https://nodejs.org/api/sqlite.html) for the service-owned account database

[EmailEngine](https://emailengine.app/) is not selected. It is a separate email API server with its own Redis, deployment, licensing, and operating surface. That is too much permanent overhead for a single-user self-hosted deployment. Its documentation remains useful as a protocol behavior reference. Reconsider it only if maintaining provider adapters becomes more expensive than running another service.

Nodemailer's high-level SMTP transport is not selected. Brain's at-most-once handoff requires an exact awaited hook after the server's `354` reply and before the first DATA byte; a high-level `sendMail` boundary cannot prove that ordering. The first-party adapter is intentionally narrow: one physical connection per authenticated session; bounded greeting and multiline-reply parsing; EHLO, mandatory STARTTLS where configured, authentication, MAIL FROM, RCPT TO, DATA with dot-stuffing, and QUIT; strict deadlines and no pooling, automatic reconnect, ambient proxy, or protocol logging. Its byte transport may be direct or an explicitly authenticated relay, but SMTP parsing and the DATA barrier always stay in Brain. PR0 defines this contract but implements no network adapter.

The first local account store uses Node 22's built-in `node:sqlite`. It gives
this slice transactions, foreign keys, a busy timeout, WAL checkpoints, and
secure deletion without introducing a native addon whose ABI could differ on
the production host. Node still marks this API experimental in Node 22, so the
Mail service and its exact-artifact smoke command suppress only that named
warning with `--disable-warning=ExperimentalWarning`; broad warning suppression
is forbidden. The smoke reads the service's stderr as records through
[`mail-log-lines.mjs`](../scripts/mail-log-lines.mjs): a line that is not one
— a DeprecationWarning from a minor Node release, which that flag does not
cover — fails by name with the line quoted rather than as a SyntaxError from
inside `JSON.parse`, and records compare as a multiset, so a second provoked
refusal cannot make the check depend on the order two requests raced in. A
future backup implementation must use the SQLite backup API or a checkpointed
snapshot and receive its own exact production-artifact proof.

No listed library is added by PR0.

## 4. Trust and process boundary

Future runtime shape:

```text
browser
  |
  | existing Brain HTTPS session
  v
brain.service                 user: brain
  |
  | /run/brain-mail/brain-mail.sock
  | root/systemd-owned socket, group brain-mail-client, mode 0660
  v
brain-mail.service            user: brain-mail
  |             |             | private bounded IPC
  | IMAP TLS    | private FS  v
  v             v          brain-mail-mime worker
IMAP provider   SQLite/blobs  user: brain-mail-mime
                              no network, no credential mount

brain-mail -- WSS + HMAC/Access --> Cloudflare byte relay -- raw TCP --> SMTP
     \________________ Node TLS with original SNI to provider ______________/
brain-mail -- TLS --> SMTP        direct: pinned literal IP, original SNI, 465/587

systemd-wrapped key -> one account credential inside protocol adapter
```

The service socket is not bound to TCP. Nginx and Cloudflare never expose it. A root-owned systemd socket unit creates `/run/brain-mail/brain-mail.sock` with group `brain-mail-client` and mode `0660`; only the `brain` service account belongs to that unique client group. The mail process accepts the inherited socket rather than replacing it. The protocol is bounded HTTP over the Unix-domain socket with strict body, header, request-count, and deadline limits. Node 22 has no public `SO_PEERCRED` API, so the design does not promise a literal peer-UID check or add a native addon solely for one. If a second application ever joins the group, systemd `LoadCredential=` may supply an optional short-lived HMAC capability with nonce/replay rejection as defense in depth; it is not a substitute for the socket ACL.

PR2 fixes the service-shell limits below. The process fails closed unless systemd passes exactly one descriptor named `brain-mail` as file descriptor 3. It never binds a path, listens on TCP, or unlinks the socket.

The immutable Brain release remains `root:brain` and is never made readable by the `brain-mail` identity. Immediately before service start, a root-owned helper resolves one immutable release and projects exactly 66 allowlisted compiled Mail files across four allowlisted directories into `/run/brain-mail-runtime/current`. The frozen release also carries generated third-party notices. The set includes twelve Gmail OAuth, API, sync, send, and content modules under `providers/gmail`, the custom-domain Inbox sync, thread-mutation, and raw-message content adapter under `providers/imap`, plus the provider-neutral message cache, background sync, the IMAP IDLE supervisor, the change feed Brain long-polls, durable outbox, dormant draft contracts, local search, content cache, bounded raster inspector, MIME client modules, the owner's sync pause, and the optional SMTP runtime bundle. ImapFlow, `ws`, and the SMTP transport are bundled into audited runtime artifacts, and `jose` is bundled into the Gmail OAuth module, so the isolated runtime does not read the application `node_modules` tree. That projection is `root:brain-mail-runtime`, directories are `0550`, files are `0440`, and the service has read-only membership in that dedicated group. The same group receives execute-only traversal on `/opt/brain` so the process can reach the separately root-owned Node runtime, but it cannot list the directory or traverse the `root:brain` release and notes directories. `/etc/brain` and `/opt/brain/notes` are also hidden from the Mail namespace. The main Brain unit remains unchanged until the staged `brain-mail-client` drop-in is deliberately installed through the operations gate.

| Boundary | Limit |
| --- | ---: |
| Header bytes | 8 KiB |
| Header count | 32 |
| JSON body bytes | 16 KiB |
| Header deadline | 2 seconds |
| Absolute request deadline | 5 seconds |
| Account connect verification budget | 10 seconds |
| Provider sync/action/send budget | 10 seconds |
| Keep-alive timeout | 2 seconds |
| Requests per connection | 32 |
| Concurrent connections | 16 |

The versioned service API keeps `GET`, `POST`, and `DELETE /v1/account` for the
one-account compatibility path and adds `GET`/`POST /v2/accounts` plus
`PATCH`/`DELETE /v2/accounts/:accountId`. Account responses are redacted: they
contain provider and endpoint metadata but never a password, token,
ciphertext, wrapping-key state, Google identifier, or raw provider response.
The v2 list is capped at seven accounts, email uniqueness is global after
normalization, and IMAP `POST` still validates DNS, verified implicit TLS or
mandatory STARTTLS, observed peer equality, and authentication before saving.

`PATCH /v1/sync { "enabled": boolean }` is the owner's Mail switch, and it is
on the socket because the setting is in a file this process cannot read: the
unit runs as `brain-mail` and `/var/lib/brain/settings` is not readable to it.
The body is exactly that one boolean; anything else is a 400. Off stops all
three workers — the background sync scheduler, the outbox drainer and the SMTP
submission worker — and each of them aborts its provider call and then awaits
the pass in flight, so a pass mid-fetch drains rather than tears. While the
service is paused, `POST /v1/sync`, `POST /v1/send` and
`POST /v1/drafts/:draftId/send` are refused `409 sync_paused` before admission,
so no reservation is taken and no outbox row is written; every read, including
`GET /v1/send/:operationId`, answers as it always did. Nothing is deleted: not
an account, not a credential, not a cached body, and not a queued outbox row,
which stays queued and delivers when the switch comes back on. Commands are
serialized, so a resume that arrives while a pause is still draining runs after
it rather than being dropped. The answer is `{ "apiVersion": 1, "paused":
boolean }`.

The flag is durable, as a `sync_paused` row in the service's own `meta` table,
and the service honours it at startup instead of syncing and sending for one
interval after every restart. The startup record on stdout carries what that
start actually did, as `"phase": "running"` or `"phase": "paused"`. A missing
row, and any value the service did not write, read as running: the fail-open is
deliberate, because Brain sends the switch again at every startup, so a wrong
`false` costs seconds of syncing while a wrong `true` is a mail client stuck
off with nothing in the interface to explain it.

Brain says the Mail switch to the service twice, from
[`lib/mail/module-sync.ts`](../lib/mail/module-sync.ts):
when the owner flips it, and once at startup from `instrumentation.ts`,
not awaited, so a socket that does not answer never holds the web process at
the door. The second call is the repair rather than belt and braces, because
the service restarts on its own and a portable restore can land a settings file
beside a service that never heard about it. A PATCH that does not land does not
fail the switch: the setting is written either way, `PUT /api/settings/modules`
answers the pair plus `mailService: "unreachable"`, and the Modules row says so
in a sentence instead of reverting. Separately, every `/api/mail/*` route in
Brain answers `409 { "error": "module_off", "module": "mail" }` while the switch
is off, refused in `proxy.ts` before any handler builds a client.

`GET /v1/changes?cursor=<n>&wait=<ms>` is how Brain hears that mail changed
while the service still never dials out. The service keeps the last 256 change
records in memory under a monotonic cursor
([`change-feed-ring.ts`](../lib/mail/service/change-feed-ring.ts)), each
`{ accountId, mailboxIds, kind }`: `sync` when a pass commits a new generation
or changes threads, `mutation` when a thread action lands (the owner's, an
agent's, or the new-senders screen's archive and restore) or a new-senders
decision or switch changes what the lists show, and `content_ready`, with the
`messageId`, when a body becomes ready. The answer is `{ apiVersion: 1, cursor,
changes }`. A read without a cursor answers at once with the cursor to wait
from. A caught-up read is held for `wait`, at most 25 seconds, and answers on
the next record or empty with its own cursor. A cursor that has left the ring,
or that this process never issued, answers `reset: true` rather than the part
that is left; the cursor starts at a random point of a 2^48 range, so a cursor
Brain kept across a service restart resets instead of matching a stranger's
number. One read may be held at a time and a second is refused
`409 mail_changes_busy`. While Mail is paused the route answers nothing: a held
read waits out its time and gets its own cursor back, and the records gathered
meanwhile are still there after the resume. A record names an account, its
mailboxes and at most a message id, never a subject, an address or a body.
Stopping closes the feed before anything else: the held read is an active
keep-alive request that `server.close()` would wait on until the 12-second
shutdown deadline ended the process with exit 1, so it is answered empty with
its own cursor on a connection the service then closes, and any read after it
is refused `503 mail_sync_unavailable` the same way. The artifact smoke holds a
long poll and expects SIGTERM to exit 0 within eight seconds.

Brain reads the feed from one loop per process,
[`lib/mail/change-feed.ts`](../lib/mail/change-feed.ts), started beside the
reminder scan in `instrumentation.ts` and stopped with the SSE streams on
shutdown. It re-arms the moment an answer lands, backs off from one second to a
minute after a failed read or a quiet answer the service did not hold, and
sleeps while the Mail switch is off, waking on the switch's own event. Each
answer leaves as one `mail` event per account and kind on `brainEvents`, which
`/api/events` streams to open tabs as `event: mail` with no `id:` line. Mail
events stay out of the 256-entry replay journal, so a burst of ready bodies
cannot push out the note events a reconnecting tab needs; a tab that
reconnects reads its mail again instead of being replayed. A `reset` from the
service, or a first answer after reads that failed, is one `reset` event, and
every tab reads what it shows again once.

An edit may omit the password to keep the saved secret; first setup may not.
`DELETE` is local-only, removes only the selected account and its cache, and
never opens IMAP or mutates the remote mailbox. Once more than one account
exists, both legacy v1 mutations fail with `409 account_selection_required`
instead of guessing a target. Reservations still carry no account
configuration, provider endpoint, credential reference, message, or mailbox
content. Health reports local schema version `2`. The repository-staged Gmail
message path exists. Once its runtime is wired to an account, health reports
`degraded` until a private configuration and real canary prove readiness; it
does not claim provider success from local wiring alone.
The systemd definitions, projector, key tool, and Brain client drop-in are
staged in the repository; installation and enabling remain a separate
fail-closed operations gate.

The 5/10-second budgets apply while an account mutation waits for admission and while DNS/TLS/auth is cancellable. Once an atomic local commit starts, the HTTP handler waits for its true result instead of returning a false timeout followed by a late write. Disconnect atomically renames the active cache out of the live namespace, removes account state, and fsyncs the directory; bounded recursive deletion of the staged cache continues in the background and is retried at service startup. Thus a large cache cannot hold the API mutex for the full physical deletion, and no staged cache is ever treated as active mail state.

The Brain process sends account IDs, operation IDs, idempotency keys, mailbox IDs, and content hashes. The mail service owns remote paths and sync cursors. Brain never sends a password, refresh token, or access token during normal operation. Account setup hands each IMAP or SMTP secret to a narrow provisioning path and receives a separate opaque `{ id, version }` reference. The two references may deliberately point to the same encrypted secret, but the data model never assumes that they do.

A systemd credential supplies only the 32-byte wrapping key outside releases.
In schema v2, account metadata lives in `local.sqlite3`; each password is a
separate AES-256-GCM credential row authenticated against its account ID,
credential kind, opaque credential reference, and version. Provisioning keeps
separate credential and transport-binding references and returns only redacted
account metadata. On first start, the service decrypts the legacy
`account.v1.json`, preserves its account ID and reference versions, commits the
account and credential in one SQLite transaction, then renames the old envelope
to `account.v1.migrated.json`. A durable migration marker plus crash recovery
makes this idempotent. Disconnect does not need to decrypt the selected
credential, so a lost key or corrupt ciphertext cannot trap local deletion.
The adapter owns the connection policy: complete-set DNS validation, a
validated literal IP, original hostname for SNI and certificate verification,
mandatory implicit TLS or STARTTLS, logging disabled, ambient proxy use
disabled, and direct transport. ImapFlow receives the password only inside this
adapter edge; tests prove that STARTTLS occurs before LOGIN and that PREAUTH
cannot falsely validate an untested password. Owned request, plaintext, key,
IV, tag, ciphertext, and decoded-password buffers are overwritten on all
handled exits. JavaScript strings and internal third-party-library copies
cannot be reliably overwritten, so process isolation and disabled logging
remain primary controls.

For SMTP through Cloudflare, Brain signs a fresh challenge-bound request for one validated literal public IP on port 465 or 587. The Worker opens no TCP socket before HMAC verification. It opens one raw socket with TLS disabled, never reconnects, and relays bounded sequenced frames. Node 22 wraps the relay-backed Duplex with `tls.connect({ servername: originalHostname, rejectUnauthorized: true })`, so the SMTP TLS session terminates in Brain and at the provider. On port 587 only the greeting, EHLO, and STARTTLS command cross the relay before the inner TLS handshake. AUTH and message bytes cross only inside that verified TLS session. If Cloudflare reports a remote address it must equal the signed literal target; a null value is recorded honestly and never turned into observed-peer evidence. The factory overwrites its owned temporary buffer after session creation; process isolation remains the primary control because third-party libraries can create copies. Rotation increments reference and binding versions and invalidates stale workers. The parser unit disables core dumps and never mounts the wrapping key into the parser worker.

MIME parsing and HTML sanitization run in a separate bounded worker identity. Immediately before IPC, an exact validator projects only the operation ID, raw-blob hash and size, deadline, and named parser budgets. Unknown, nested, accessor-backed, endpoint, socket, credential-reference, and secret fields cannot cross the boundary. The worker has no outbound network and no access to the service credential directory or durable local database.

## 5. Filesystem and data classes

Current repository-staged account and Gmail cache layout, plus future protocol
storage:

```text
/var/lib/brain-mail/
  account.v1.json     legacy encrypted bootstrap; present only before migration
  account.v1.migrated.json  inert migration archive until that account is deleted
  cache/<accountId>/  account-scoped local Mail state
    messages.sqlite3 rebuildable Gmail thread/message cache, sync cursor,
                     local header/preview FTS5 index, and the body cache's
                     rows: the prefetch cohort and what each body holds
    content-blobs/   rebuildable fetched raw MIME, text and sanitized HTML
                     parts, attachments and remote images, by content hash
    content-incoming/  a raw message while the provider streams it, before
                     it is published into content-blobs/; empty at rest
    outbox.sqlite3   durable idempotent send operations and MIME payloads,
                     plus dormant local draft records and mutation receipts
  local.sqlite3       current account metadata and encrypted credentials
  senders.sqlite3     the new-senders screen: known addresses, the owner's
                      accept and block decisions, and what each block archived
  cache.sqlite3       future protocol-neutral mailbox index
  blobs/
    local/            durable locally-created MIME and draft attachments
    cache/            rebuildable fetched MIME and attachments
/run/brain-mail/
  brain-mail.sock
```

`local.sqlite3` is the current authoritative account store. The migration from
`account.v1.json` runs automatically and transactionally before the service
accepts account requests. The per-account Gmail message cache is rebuildable.
The outbox and its draft tables are durable local state and must not be
described as reconstructible mailbox cache even though account-scoped
disconnect removes the complete local account directory. Protocol-neutral
`cache.sqlite3` and blob stores remain future work.

Message bodies are the one data class here that grows with the mail rather
than with the owner's own actions. Each account keeps, in `content-blobs/`,
the bodies of its 200 newest Inbox messages from the last 30 days, fetched
before anyone opens them, plus every body the owner opened. That is mail
content from senders sitting on the server's disk, as opened letters always
did, now for letters nobody has read yet. `bodyCacheMaxBytes`, 48 MiB per
account, bounds all of it together: raw MIME, both rendered parts,
attachments and fetched images count. Past the budget the least recently used
body goes first, by one key: when the letter was sent or last opened,
whichever is later. An open buys a body the standing of a letter that arrived
at that moment and no more. The first version ordered every unopened body
before any opened one, which let opened letters fill the budget until each new
letter was evicted as it landed. The one exception is a body nobody opened
whose raw message is past 4 MiB, a thread the provider sized too small for
the prefetch's gate: that one goes before any other. A letter that size the
owner opened keeps its place by when it was opened, like any other: giving it
up first took its attachments from under a reader that still showed it. A
body opened in the last hour, or the letter a live draft answers or forwards,
is never taken, so those can hold an account over the budget. An evicted body
reads as never fetched: opening it fetches it again. Its attachment and image
ids went with it, since a parse names them afresh, so a reader still showing
the letter past its hour gets not found for them until it opens the letter
again. The cohort records when an evicted body went and what it held, and the
prefetch leaves it alone, along with every letter older than it, unless it
fits the room left and is newer than the oldest body kept (§10). §10 says
what the prefetch does not fetch.

Rules:

1. `/var/lib/brain-mail` is owned by `brain-mail:brain-mail` with mode `0700`.
2. `/run/brain-mail` is root-owned with group `brain-mail-client` and mode `0710`; `brain-mail.sock` uses group `brain-mail-client` and mode `0660`, so the Brain client can traverse only to the socket.
3. Databases never live inside an immutable Brain release.
4. `local.sqlite3`, `senders.sqlite3`, every account-local `outbox.sqlite3`, and `blobs/local` are backed up together from one consistent snapshot. `senders.sqlite3` is owner state, not cache: its decisions are the owner's own words and nothing rebuilds them.
5. `cache.sqlite3` and `blobs/cache` may be deleted and rebuilt from IMAP.
6. Blob names are content hashes, not sender filenames.
7. A database row becomes visible only after its blob is durably written and verified.
8. Garbage collection never removes a blob referenced by local state or an active cache generation.
9. Mail data never enters `/opt/brain/notes` unless the user explicitly saves a message as a Brain page.

### Local search

The per-account FTS5 index in `messages.sqlite3` holds subjects, participants
and previews, never bodies, and nothing is fetched from a provider to answer a
search. A thread that arrives by sync is indexed as it lands; the threads a
new generation already holds are indexed in bounded batches of 500, and the
background scheduler runs one batch beside each account's sync step until the
index reports `ready`, so an account with thousands of threads is searchable
in full minutes after it connects or resyncs. A search also advances the build
by one batch, which is all that drove it before the scheduler did. Two Brain
routes read it. `POST /api/mail/search` answers one account
in one mailbox behind a cursor and is the Mail surface's search. `POST
/api/mail/search/all` takes `{ query, limit }` alone, asks every connected
account in its widest mailbox (`all` where the account's capabilities list it,
otherwise `inbox`), merges the pages newest first and cuts the merge to
`limit` (1 to 20, 20 by default), naming per account the mailbox searched, the
index state and whether that account's page was cut short, plus one folded
`indexBuilding` and `truncated`. It is the ⌘K palette's door and has no
cursor. The every-account route shares its fan-out and merge order with the
MCP tool `search_mail` through `lib/mail/search-all.ts`, so an agent and the
palette read the same rows in the same order for the same query; the
single-account route calls the service's search directly.

### New senders

A first letter from a stranger waits for one decision, Accept or Block,
instead of landing among people the owner already writes with. The service
owns the rule; Brain only shows it.

**Identity.** A sender is the normalized address of the From on a thread's
first message: lowercased, an international domain written in punycode
(`node:url` `domainToASCII`), display name, angle brackets and RFC 5322
comments dropped. Its domain is everything after the last `@`.
`normalizeSenderAddress` in [`senders.ts`](../lib/mail/service/senders.ts) is
the only reading. Three things it deliberately does not do: it keeps a plus
tag and Gmail's dots (`a.b@gmail.com` and `ab@gmail.com` are two senders), a
From that does not normalize is never known, decided or gated, and a domain
decision covers that domain only, not its subdomains.

**The owner.** The owner's own addresses are every account's address plus
every address the owner has been seen sending from: the From of each cached
message Gmail marks as sent (its `SENT` label), learned into `own_senders`.
Only Gmail teaches aliases. An IMAP account's cache holds its Inbox alone and
carries no sent mark, and the scan of its Sent folder (below) deliberately
learns none: a Sent folder also holds letters the owner did not write, an
alias is the owner for good, and one blocked sender's letter filed there
would have stopped his block archiving, refused the block a second time and
taken his whole domain out of reach. So an alias used only from an IMAP
account stays unknown to the screen. A
decision about an own address (address scope) or an own domain (domain
scope) is refused with `mail_sender_own_address`, and a thread whose first
message is the owner's, by the sent mark or by its From being an own
address, is never gated and never archived, on every provider. The address
has to be enough: a letter the owner sends from one of his accounts to
another carries no sent mark where it lands, and since no decision can be
made about an own address, holding it would hold it for good. The residual is
a forgery: spam that puts the owner's own address in its From passes the
screen, and catching it stays the provider's spam filter's job, as it was
before the screen existed. Domain scope is also refused for the big
mail providers (`MAIL_SENDER_DOMAIN_SCOPE_REFUSED`, with
`mail_sender_domain_scope_refused`), and the state answer lists those
domains and the owner's own as `domainScopeRefused`, so the UI never offers
"Everyone at <domain>" for them.

**The store.** `senders.sqlite3` sits beside `local.sqlite3` rather than
under `cache/`, because the cache root holds account directories and nothing
else, and one decision covers every account. It opens with the caches' WAL,
`synchronous = FULL`, `secure_delete` and mode `0600`, and is schema-versioned
the same way: `user_version` 1, and a newer file is refused. Its tables are
`screen_state(enabled, enabled_at)`, `known_senders(address, source,
added_at)`, `own_senders(address, added_at)`, `sender_decisions(decision_id,
key, kind, decision, decided_at, replaced_by)` (one standing decision per key;
a verdict a later one replaced stays, marked, with its own effects),
`decision_effects` (the known entry an accept added, and every thread a block
archived or claimed as a copy of one it archived, with the newest date of a
letter the owner did not send and its first message's Message-ID at the time,
each `pending` until the provider has answered), `backfill_progress` (each account's cursors and the moment its
backfill finished), `pending_restores`, and `sent_scan_progress(account_id,
cursor, updated_at)`, where each IMAP account's Sent-folder scan stands. That
last table came after version 1 shipped and is created on every open rather
than under a new `user_version`: the release before it opens the same file
and steps over a table it never reads, so a rollback keeps the screen. Only
addresses, domains, thread ids, times and that cursor's positions in a folder
are stored. A file that cannot be opened leaves the service running
without the screen: every thread ungated, the routes answering
`mail_senders_unavailable`.

**The flag.** Every thread item the service answers (a list, a mailbox page,
a search page, a detail, a mutation result) carries `newSender`, computed when
it is read and never cached. It is true when the switch is on and this
account's backfill has finished, the thread is in the Inbox and its category
is `people`, its first message is dated after the account's gating moment and
starts a conversation, and the sender is neither the owner, known, nor decided
at the address or the domain. It is tier 5 of the thread-state contract
(`x-brain-mail-thread-state: 5`). The tier is read as a number and clamped to
the highest one the build knows, so a later client still gets every field
this service has; a service from before tier 5 reads `5` as the original
shape, which strips stars and categories for as long as a release that pairs
a new Brain with an old service lasts. A failure reading the screen answers
`false` for the page rather than failing the list. A waiting thread also
carries `newSenderFrom`, its first message's From with the address normalized
as a decision reads it and the display name as cached, and no other thread
carries one: a decision names that sender, and neither the first entry of
`participants` nor a Reply-To is that. It is tier 5 with `newSender` and
leaves with it in every lower projection. The name is passed through for the
UI to say and is never written to `senders.sqlite3`. While the switch is on, a
thread carries `senderBlocked: true` only while the next archive step will
try to take it out of the Inbox: the mark reads the archiver's own targets
(`archiveTargets`), so it cannot promise an archive the archiver will not
make. Those are the Inbox threads within the archiver's scan whose first
sender the archiver's rule blocks (the address's block, or the domain's block
for an address the owner does not know), less the ones the owner put back
after the block archived them with nothing newer since from anyone but him
(by the thread's own record, or an IMAP copy by its Message-ID), and less
the ones the archiver leaves alone for an hour after a failed archive. A
thread in that hour carries no mark and shows in the Inbox until the next
try, so a letter the provider refuses outright shows between its hourly
tries rather than vanishing for good. The pre-check is cheap (a standing
block for an Inbox letter), and the archiver's Inbox listing is read at most
once per page and only when it passes. No waiting thread carries the mark,
and it leaves the lower projections with the other two. The mail push reads
it to stay quiet about a letter already refused in the minute between its
arrival and that archive, and the Inboxes in the UI leave a marked thread
out.

**Replies.** A first message that carries `In-Reply-To` or `References`
answers someone, and cold outreach carries neither, so a reply-shaped letter
passes unless it is a stranger's follow-up: it still waits when a Message-ID
it names resolves in the cache to a letter from the same sender, or when that
sender already has a letter waiting in the account (IMAP keeps one message a
thread, so a cold sequence arrives as separate reply-shaped threads). A fresh
stranger who forges `In-Reply-To` passes; nothing the cache holds says who
they are, and that residual is accepted. The cache keeps the shape in
`messages.is_reply`, set by both adapters (Gmail from the two headers, IMAP
from the envelope's In-Reply-To), beside `messages.from_owner` for the sent
mark, and looks messages up by Message-ID through `messages_rfc_message_idx`.
IMAP does not fetch `References`: its length is the sender's to choose, a
reply without In-Reply-To is gated like a first letter, the safe way, and the
list-header parser steps over any field it does not read, so a long header
never hides `List-Id`. Both columns and the index are additive on schema v1,
so an older runtime ignores them and writes the column defaults. On upgrade
no resync is needed: `is_reply` is repaired from the stored references on
every open, which is exact for IMAP and misses only a Gmail reply that sent
In-Reply-To alone, and `from_owner` fills as each thread is refreshed by a
sync.

**Known.** Switching the screen on is the moment known is computed. Each
account's backfill, one scheduler step per account page beside the search
index, reads the From of every cached message, then the To and Cc of every
message the owner sent or that sits in a Sent-mailbox thread, in windows of a
thousand rows, from the cache and never from a provider (the one read the
screen does make at a provider is the Sent-folder scan below). It finishes only
after the account's initial sync has finished (an active generation and
nothing staged), and the moment it finishes is when that account starts
gating: the later of `enabled_at` and that moment. An account whose backfill
has not finished gates nothing, and the others go on gating; that is also
what an account whose cache cannot be read does. Once an account gates, its
From phase stops, so a stranger stays a stranger; its Sent phase goes on
reading new rows. On Gmail, whose Sent mailbox is cached, that makes the
people the owner writes to from any client known and teaches new aliases. An
IMAP account caches its Inbox alone, so the Sent phase finds nothing there,
and the Sent-folder scan below reads the recipients at the provider instead:
someone the owner writes to from his phone over IMAP, from an address already
his, is known within a scan window of the letter reaching the server's Sent
folder. A send that reaches `sent`
through Brain, on
either transport, makes its To and Cc known (the outbox store's `onSent`,
which never sees Bcc), whether the owner or an agent sending in the owner's
name wrote it. An Accept makes its address known.
`backfillComplete` in the state answer turns true when every connected
account has finished. The screen is on by default: the first start of a
service that has it creates the file switched on.

**The Sent folder on IMAP.** `scanSentEnvelopes` in
[`sync-adapter.ts`](../lib/mail/providers/imap/sync-adapter.ts) reads an IMAP
account's Sent mailbox at the provider, and it is the only read the screen
makes outside the cache. The folder is found the way the archive is (the
status section at the top, "The destination mailbox is discovered"): the
`\Sent` attribute among the flags the server itself listed
first, never ImapFlow's guess from a name, then a name mail clients give it
("Sent", "Sent Items", "Sent Messages", and the word for it in the languages
ImapFlow's own list covers, Exchange's `Gesendete Elemente` and `Éléments
envoyés` among them), at the account root or directly under the Inbox, and
only when exactly one folder answers to a name. It is opened with EXAMINE, never SELECT,
and the only fetch asks for `UID` and `ENVELOPE`: no body, no header block,
no flags, and nothing is ever stored, moved or created. (ImapFlow adds the
server's own message id item, `EMAILID` or `X-GM-MSGID`, to every fetch on a
server that offers one; nothing reads it.) Bcc is part of an IMAP ENVELOPE,
so it crosses the wire inside the TLS session with the rest, and the adapter
never reads that field.

What it learns is recipients, and only of letters the owner wrote. A Sent
folder also holds letters he did not write: a meeting forward, a delegate's
send-as, a redirect or a bounce, a shared mailbox, a migration. So the
adapter hands over each letter by itself, the From address with its To and
Cc addresses, lowercased, at most a hundred a field, and nothing else (no
name, no subject, no date, no Message-ID), and only for an envelope that says
plainly who wrote it: exactly one From, and a Sender that, where the letter
states one, is that same address. The screen then keeps the To and Cc only of
the envelopes whose From is already the owner's, an account's address or an
alias `own_senders` holds, and makes them known (`source` `sent`, as for a
send through Brain). A known address is never gated again, so a letter of
theirs that was waiting leaves New senders on the next list read, and the
change feed is told when a batch taught something, so an open tab reads
again. No From found there becomes an alias, and the scan writes nothing to
`own_senders`. The branch that first carried this scan did write aliases and
never shipped, so there is no row to migrate.

It is bounded on every side. One session a call, one fetch a session, 250
envelopes a fetch. The first run takes the folder as it stands and walks it
newest first for at most 5,000 envelopes, which is twenty windows and the
letters that hold the people an owner writes to now; what is older is not
read, and whoever was last written to before it waits once in New senders, as
everyone did before the scan. Later runs read only what is above the highest
UID read, lowest first, and mail that arrives during the first walk is read
before the walk goes on. When what is new spans no more UIDs than a batch it
is fetched by that range; otherwise the server is asked which UIDs exist
(`UID SEARCH UID n:*`) and the lowest batch of them is fetched, from the
first UID it named to the last and no further, so a letter a
hundred thousand UIDs above the cursor, on a server that numbers across the
whole account, is one session away and not a window for every 250 UIDs
between. When the search named no more than a batch, reading them is reading
the folder to its end, and the cursor goes there. The walk goes down by sequence number under a UID ceiling rather
than by UID range: the UIDs of a folder the owner prunes are sparse,
while a sequence range is always as full as it is wide, and because sequence
numbers only move down when another client expunges, no unread letter is ever
above the stored end; one already read that slid into the range is known by
its UID and left out. A FETCH response that carries no envelope, which is how
a server reports another client's flag change in the middle of the answer, is
stepped over. The position is the adapter's own token
(`s1_<uidvalidity>_<highest uid>_<walk end>_<walk ceiling>_<walk remaining>`),
kept per account in `sent_scan_progress` and written in the same transaction
as what the batch taught, and only while the screen is still on from the
moment the scan began: a scan in flight when the owner switches the screen
off writes nothing. A UIDVALIDITY other than the token's, or a next UID at or
below a UID the token says was read (a mailbox restored under its old
UIDVALIDITY), starts the walk again with the cursor replaced. A cursor the
adapter cannot read, and a row in the store that is not a token, read as no
cursor.

One letter cannot hold it. A batch that was asked for and not read (an
envelope line past the session's 64 KiB limit, which a Bcc blast reaches
though the adapter never reads Bcc, a server too slow for the ten-second
session, a page with more envelopes than were asked for) answers
`batch_failed`, and the next call at the same cursor asks for half as much,
and stays that narrow until the range that failed has been gone through. A
batch of one is not yet the letter. In the steady state every batch is one
letter, the one just sent from the phone, and one failure of it is as likely
a dropped connection: it is asked for again, and passed over only on its
third failure running, the count starting again with any batch that reads.
One failure is enough when ImapFlow names the session's line limit as what
ended the stream, because that letter will not read next time either. A
letter passed over moves the cursor past its one UID and no further, and the
answer counts it. Finding one letter in a full batch takes about seven failed
windows and as many that read, and two more for the letter itself. A search
that cannot be read (thousands of new UIDs on one line) turns into plain UID
ranges a batch wide, and stays that way for as long as the ranges hold
letters, so it costs one failed window and not one a batch; a range that
comes back empty says the UIDs are sparse, and the search is asked again. A
stop, and a session that failed before it asked for a batch, narrow nothing.
All of this is in memory, so a restart finds the letter again the same way.

A quiet folder costs no login. The sync's own session, open anyway, asks the
Sent folder's `STATUS (UIDNEXT UIDVALIDITY)` after its Inbox work, and LIST
again when its ten minutes have run out, and the scan that follows opens a
session only when that answer differs from its cursor or its first walk is
not over. Otherwise it answers `unchanged` and nothing is opened. The sync
asks only while the screen has asked for a scan in the last two hours. The
adapter is not told that the screen was switched off, only that scans stopped
coming, so for up to two hours after the switch the sync still asks the
STATUS, on its own session and at no login, and after that nothing is asked
about the folder. The STATUS never fails the sync it rides on. A session is
one race against its ten-second deadline and the STATUS is inside it, so it
is given a wait of its own: a second and a half, and never more than the
session has left less half a second to close in. When that runs out the
finished Inbox page is handed back without it, and a session with less than
a quarter of a second to spare is not asked at all. A server that answers NO,
or does not answer in time, is not asked again for ten minutes. For those ten
minutes, and whenever no sync has run since the last STATUS was taken, the
scan has no STATUS to go by: it opens a session, and if that session finds
the folder quiet it leaves the folder alone for ten minutes.

The STATUS is not taken on trust for ever. Whatever it says, the scan opens
a session of its own once in six hours, four logins a day, so a server that
answers STATUS from a cache it does not refresh still has its Sent mail read.
And when a STATUS sends the scan into a folder that stands exactly where the
cursor left it, that STATUS is rested for ten minutes like one that refused,
so a stale answer costs six logins an hour and not one a window.

The scheduler runs it as a step of its own (section 8): only for an IMAP
account, only while that account's last sync came back healthy, after the
visit's cache steps so that a scan holding its session to the deadline does
not keep the bodies, the index and the archiver waiting, at most once per
fallback interval and never more than once a minute from one scan's start to
the next, and never as a continuation, so what a batch leaves waits for the
next window. The screen runs it only while the switch is on, and keeps the
cursor across a switch off and on. Pausing Mail stops the scheduler and
aborts a scan in flight.

None of its failures reaches the sync. A server that lists no Sent mailbox,
one that answers the EXAMINE with NO, and an account that lists more than
the 256 folders the adapter reads a list of are answers, remembered in the
adapter for ten minutes so hearing them again costs no session, and LIST is
asked again on a session of the sync's when the ten minutes are over; a connection
that drops before anything was asked for is a failed scan that leaves the
cursor where the last good batch put it. Each standing answer is one
`mail_sender_sent_scan` line, written once for as long as it stands, with a
`reason`: `no_sent_mailbox`, `examine_refused`, `mailbox_list_unsupported`,
`scan_failed` with the stable
`errorCode`, `batch_failed`, and `uidvalidity_changed` or `uidnext_regressed`
when the walk began again, so a server that renumbers the folder on every
session writes one line and not one a window. A batch that read envelopes
writes the same event with `messageCount`, the envelopes read, and
`recipientCount`, the addresses that became known. A letter passed over
writes it with `skippedCount` and the `reason` `envelope_line_too_long` or
`envelope_unreadable`, every time one is.

Residuals, all accepted. The recipients of a letter the owner sent from an
alias nothing has taught yet are not learned, and on an install with no Gmail
account no alias ever is. An auto-reply saved to Sent makes its recipient
known, as would any letter in Sent that carries one of the owner's addresses
as its From, and that one a stranger can use at will. On an install with a
custom-domain account whose server or mail client answers automatically (a
vacation reply, an out-of-office) and files the answer in Sent, he writes
once, the responder answers him, the answer sits in Sent with the owner's
From and his address in To, and his first letter leaves New senders within
one or two windows. The scan cannot tell such a reply from a letter the owner
wrote: what marks it is the `Auto-Submitted` header, and the scan fetches the
envelope alone. Fetching that header with the envelope would close it, and
that is not built. An install whose accounts answer nobody
automatically, or whose responder keeps no copy, is not affected. Two folders
that answer to a Sent name on a server that states no `\Sent` are not read,
as neither would be archived into, and neither is a Sent folder under a name
outside the list on such a server. Two folders that both state `\Sent` are
not a refusal: the first one LIST names is read, and the other is not. A
client that does not save its sent mail on the server teaches nothing. For
the twenty windows of a first walk, someone the owner wrote to only from
another client can still wait until the walk reaches that letter, and a
person who answers inside the window before a scan waits until the scan and
the next list read. A letter passed over teaches nothing, and three failures
running that were the network's each time pass over a letter that was
readable. The search for what is new is believed: a server whose search
names fewer letters than the folder holds has the rest stepped over unread.
The cursor names a UIDVALIDITY and UIDs and no folder, so when the server
moves `\Sent` to another folder that happens to carry the same UIDVALIDITY
the scan goes on from the old position, and the letters of the new folder at
or below it are not read. A server that hands out a new UIDVALIDITY on every
session has its walk begun again on every scan: the newest 250 letters are
read each window, nothing older ever is, the scan logs in once a window, and
the journal says `uidvalidity_changed` once. On a server that refuses the
STATUS, a letter sent from another client is learned up to ten minutes later
than a window.

**Decisions.** One standing decision per address or domain, global across
accounts. Making the same decision again answers the one that stands. A
changed verdict stands in its place under a new id, and the one it replaced
is kept, marked, with its own effects, so that undoing the new verdict gives
the old one back (below). An address's
own decision outranks its domain's, and a known address outranks a domain
block: only a block of the address itself archives a known sender's mail. A
block archives every Inbox thread whose sender it governs, in every account,
inside the request: at most 200, stopping before the provider deadline, with
`pending: true` when any are left, and `archived` naming only the threads
whose archive is on record. The rest, and every later letter from a blocked
sender, are archived by the scheduler after a sync pass that reached the
provider, 25 a step. A thread the owner moved back to the Inbox by hand stays
there until a newer letter from someone other than the owner arrives in it;
his own reply in it does not count, however his address is written (addresses
are compared normalized, an international domain in its ASCII form). The
thread's own archive record decides. An IMAP message comes back under a new
UID and so a new thread id with no record of its own, and copies of one letter
delivered in the same second cannot be told apart either, so they are
counted: the Inbox threads a decision governs with the same first Message-ID
and the same newest date stay while the finished archives of that Message-ID
and date whose threads have left the Inbox number at least as many as those
threads without a record of their own. The first copy archived claims the
others with a `pending` record, so a walk that stops between two copies
leaves the second to be archived rather than matched to the first. Two
residuals follow: a same-second copy delivered after its twin was archived
stays in the Inbox, and an IMAP letter with no Message-ID that the owner
moves back cannot be told from a new one and is archived again. It only archives,
never deletes and never marks spam. A thread the provider would not archive
is left alone for an hour. Each step that archives writes
`mail_sender_blocked_archived` with the account, `phase` (`decision` or
`sync`) and `threadCount`, and nothing else.

**One queue.** Recording or removing a decision, and each single archive or
restore, run one at a time in the screen. Work whose caller gave up while it
waited (an aborted request, a stopping scheduler) is answered at once with
`mail_senders_unavailable` and dropped unstarted, as the message service's own
mutation queue does, and request work that reaches its turn too close to its
deadline writes nothing and leaves the thread to the scheduler. When an
archive's turn comes it asks again whether this decision still speaks for the
thread (a domain block may meet an address that became known meanwhile) and
whether the thread is already archived by it with nothing newer since, and
only then writes its intent as a `pending` effect, asks the provider, and
marks the effect done. So an Undo that lands between two archives stops the
rest, one that lands during an archive waits for it and moves it back, and a
process that stops between the provider's archive and the record leaves a
pending row an Undo still finds. A provider that refuses the archive outright
leaves no row behind. Two residuals are accepted: a failure that says
nothing (a dropped connection) keeps the intent, so an Undo may move back a
thread the owner archived himself meanwhile, and on Gmail a block made while
the cache still lists a thread the owner has just archived elsewhere records
that archive as its own.

**Undo and unblock.** `DELETE /v1/senders/decisions/:id` is the toast's Undo:
the decision goes, with the known entry an accept added, and every thread
archived under it, finished or pending, goes back to the Inbox, queued in
`pending_restores` in the same transaction so a restore cut short is finished
by the scheduler: 200 inside the request, the rest 25 a step. A restore the
provider refuses for good (the thread is gone, the folder cannot take it) is
dropped, one that fails in passing is tried again up to five times, and each
drop writes `mail_sender_restore_failed` with the account, `phase` (`undo` or
`sync`) and `threadCount`. A second Undo of the same decision answers
`mail_sender_decision_not_found`, which the UI reads as already undone. The
id of a verdict that was since changed answers `mail_sender_decision_changed`
(409) and undoes nothing. Undoing a verdict that replaced another gives the
other back as it was: undoing an accept that replaced a block leaves the block
standing again with its archive where it was and moves nothing, and undoing a
block that replaced an accept moves back the block's own archive and leaves
the accept standing again with its known entry.
`?restore=false` is the Blocked list's Unblock: the decision goes, future
letters come in, and old mail stays where it is.

**Routes.** On the socket: `GET` and `PUT /v1/senders/state` (`{ enabled }`,
answering `{ enabled, enabledAt, backfillComplete, domainScopeRefused }`),
`POST /v1/senders/decisions` (`{ address, scope: "address" | "domain",
decision: "accept" | "block" }` answering `{ decisionId, archived, pending }`),
`DELETE /v1/senders/decisions/:id` answering `{ restored, pending }`, and
`GET /v1/senders/blocked` answering each blocked key with its scope, time and
archived count. Brain proxies the same shapes under `/api/mail/senders/*`
with the same-origin JSON door and the mail module gate, and the typed
methods on `BrainMailClient` validate both directions. The decision and
undo answers can name two hundred threads of up to 255 characters each, so
the client reads them under a 128 KiB ceiling instead of its 32 KiB default.
Five codes are new and relayed: `mail_sender_own_address` (400),
`mail_sender_domain_scope_refused` (400), `mail_sender_decision_not_found`
(404), `mail_sender_decision_changed` (409) and `mail_senders_unavailable`
(503). No MCP tool reaches any of this:
agents do not decide who may write to the owner.

### Draft API contract

Draft IDs and mutation IDs are random UUID-based values created by the client.
A draft keeps raw `to`, `cc`, `bcc`, subject, and text fields, so a partially
typed address is valid draft data. Address syntax is checked only at the send
handoff.

Every accepted patch or send mutation advances the revision, including a patch
whose visible value is unchanged. A repeated mutation ID with the same exact
fingerprint returns its original applied revision. Reusing that ID with changed
content fails. A stale revision cannot apply after an old receipt has aged out.
The database retains at most 128 recent mutation receipts per account. Its
separate immutable create fingerprint lets a retried create return the current
draft even after later edits without mistaking those edits for changed input.

Each account may retain 100 active drafts. Sent tombstones do not consume that
quota: the database separately retains at most the newest 100 tombstones, and
never for longer than 24 hours. One text body is capped at 1 MiB. Draft bodies
and reserved local attachment bytes are capped at 128 MiB in aggregate. The
attachment table is only a storage contract in this slice. No code can add an
attachment yet.

The send operation link deliberately has no foreign key to the retained outbox.
SQLite triggers map outbox `queued` and `sending` to draft `submitting`, then
map terminal send states to `sent`, `failed`, or `delivery_unknown` in the same
transaction as the outbox update. A sent draft keeps a 24-hour tombstone but
scrubs raw addresses, subject, body, and attachment rows immediately. If that
linked update cannot commit, the outbox state change rolls back too.

A draft stores raw address text, so exactly one module turns that text into
recipients: `lib/mail/recipients.ts`, shared by the composer and the service and
free of Node globals. It splits on commas and semicolons outside quoted display
names and angle brackets, drops empty tokens, reduces `Name <addr>` to the
addr-spec, lowercases, deduplicates across To then Cc then Bcc, and bounds the
list. Its accept set is the intersection of every validator downstream, so the
composer can never approve a list the service refuses. A newline is not a
separator — the draft codec rejects one outright, and treating it as structure
would soften a header-injection boundary. Display names are dropped rather than
encoded, because the wire format carries bare addr-specs only.

The draft-send store boundary checks the draft revision, records
the send mutation, and inserts the matching initial outbox operation in one
SQLite transaction. Before commit it rebuilds the deterministic outgoing MIME
from that exact draft revision and requires the recipients, subject, text,
reply context, request fingerprint, and stored bytes to match the proposed
outbox operation. That rebuild runs the service's own draft-to-send derivation:
a second recipient parser here changed the fingerprint for any address typed
with a capital letter and blocked the send as an idempotency conflict. Exact mutation replay returns the already-linked outbox
operation; a collision, content mismatch, or failed outbox insert leaves the
draft and mutation receipt unchanged. Terminal outbox rows remain retained
while a live draft, sent tombstone, or retained send-mutation receipt links to
them, so bounded terminal-row cleanup cannot break exact replay; sent
tombstones still expire after 24 hours.
The private `POST /v1/drafts/:draftId/send` route constructs this boundary. Its
service resolves the connected account and provider capabilities, derives any
reply context from trusted cached message metadata, chooses the immutable
Message-ID, and builds deterministic RFC 2822 bytes before calling the store.
The proposed submission is a trusted internal value, not the HTTP request, and
an HTTP body is never passed directly to the transaction boundary.
Calling the generic draft mutation and outbox enqueue methods in sequence is
not an acceptable public handoff because a crash between them could strand a
submitting draft.

The private service API is versioned by the draft response envelope and exposes
only these exact routes: `POST /v1/drafts`, `GET /v1/drafts`,
`GET /v1/drafts/:draftId`, `PATCH /v1/drafts/:draftId`,
`DELETE /v1/drafts/:draftId`, and `POST /v1/drafts/:draftId/send`. The Brain
bridge repeats account and draft ownership checks instead of trusting URL or
body fields. First create returns `201`; exact create replay returns `200`; an
accepted send returns `202`. Synchronous provider failure after the atomic
handoff does not lose the draft or operation: the durable outbox remains the
source of truth and resumes delivery after restart.

The list route returns bounded summaries only: identity, revision, state,
intent, subject, send status, and timestamps. Recipient text, body text, and
attachment metadata require the single-draft route, so the valid 128 MiB
account quota can never become one oversized list response or one equivalent
in-memory projection. The list wire envelope is capped at 2 MiB. A full draft
request or response may use up to the 24 MiB `maxDraftBodyBytes` admits, because
a valid 1 MiB text body can expand substantially when JSON escapes control bytes
and an attachment send carries 13.68 MiB of base64 beside it.

Every mutating HTTP route carries its disconnect signal and absolute deadline
through the service into the SQLite store. The store checks that admission
again immediately before `COMMIT`; a disconnect or expired request rolls the
transaction back and cannot create, patch, delete, or enqueue late. Exact send
replay first resolves the already-durable operation and mutation receipt. A
later `reauth_required` state or lost provider capability blocks only a new
handoff, not a replay of one already accepted; replay also does not start a
second synchronous delivery attempt.

SQLite must run with foreign keys enabled, a busy timeout, bounded transactions, and WAL mode. Backup uses the SQLite backup API or a checkpointed snapshot, not a copy of live database files. The [SQLite WAL documentation](https://sqlite.org/wal.html) is the operating reference.

Schema numbers migrate forward, never refuse: the account store keeps a forward-only ladder keyed by `user_version`, the outbox migrates v1 to v2 to v3, and both caches stay additive at v1 with a rebuild as their migration path. Forward only means exactly that — an outbox at v3 is refused by a service that writes v2, because its reader would find no message in the row — so the way back from a release that migrates is a snapshot taken before it: `ops/brain-mail-state-rollback.py snapshot`, restored with the same script's `restore`, documented in [`mail-account-connect-operations.md`](./mail-account-connect-operations.md). The oldest supported fixture set under `test/data-versions/` must open in CI.

## 6. Provider-neutral ports

Executable TypeScript contracts live in [`lib/mail/ports.ts`](../lib/mail/ports.ts). They define:

- opaque credential references
- separate IMAP and SMTP authentication identities
- opaque trusted bindings from account, protocol, endpoint, and auth identity to one credential
- standard TLS endpoint descriptions
- complete-set DNS validation with a five-minute maximum generation lifetime and pinned dial targets
- a TLS proof for configured literal address, original hostname/SNI, and verified TLS without inventing an unavailable observed peer
- a bounded SMTP egress-tunnel port for direct or authenticated byte-relay transport
- adapter-owned IMAP/SMTP session factories with pinned-IP/original-SNI policy and auth-after-TLS ordering
- IMAP metadata sync, separate bounded raw-MIME fetch, and APPEND contracts
- awaited durable callbacks immediately before SMTP DATA and IMAP APPEND literal bytes
- SMTP submission outcomes with per-recipient acceptance and rejection
- streaming content-addressed blob storage
- a versioned persistence boundary
- one atomic transaction for fetched rows plus their resume-cursor advance
- optimistic compare-and-swap for every async worker transition
- an isolated MIME parser port with no network or credential access
- atomic aggregate quota admission for connections, fetches, parsers, SMTP submissions, queues, and storage
- the inherited Unix-socket service surface

Session factories and adapters do not own product state. They bind one provider connection to a trusted account identity and translate protocol operations into these ports. State machines decide whether a cursor or submission can move forward.

Every worker reads a versioned record, computes one pure transition, then writes with compare-and-swap. A late network response outside its lease is rejected even when recovery has not run yet. A response after another worker commits also loses the compare-and-swap.

## 7. Endpoint and TLS policy

Only these combinations are accepted:

| Protocol | Port | TLS mode |
| --- | ---: | --- |
| IMAP | 993 | implicit TLS |
| IMAP | 143 | mandatory STARTTLS |
| SMTP Submission | 465 | implicit TLS |
| SMTP Submission | 587 | mandatory STARTTLS |

Port 25 is not a client submission port and is rejected. Plaintext and opportunistic TLS are rejected. Certificate verification remains enabled. STARTTLS capability must be confirmed before credentials are sent.

The account form accepts a DNS hostname, never an IP literal. On every connection and reconnect, the service resolves all A and AAAA results and rejects loopback, private, link-local, carrier-grade NAT, multicast, unspecified, benchmark, NAT64, and unsafe protocol-transition targets. If any answer is forbidden, empty, duplicated, malformed, or over the answer budget, the complete resolution generation is rejected.

Each protocol-session factory configures one validated literal IP while retaining the original hostname for TLS SNI and certificate validation. A hostname re-resolution inside the adapter is forbidden. A DNS generation expires no later than five minutes after resolution, and a connection deadline cannot exceed that expiry. IMAP tries validated addresses sequentially without credential spray: each non-final target receives a fair budget capped at three seconds, while the final target receives the entire remaining global budget. Authentication failure is terminal; transport or TLS failure may advance to the next address. The provider-neutral TLS proof records the configured literal address, original hostname/SNI, and successful verified implicit TLS or mandatory STARTTLS. A direct Node socket must match its observed remote address. An authenticated relay passes the literal target without provider-hostname fallback; if Cloudflare returns a remote address it must match, while a documented null remains null. Brain still verifies the provider certificate against the original hostname over the inner TLS session. A reconnect requires a newly resolved and validated generation. Proxy environment variables are not inherited by the service.

The IMAP and SMTP session factories receive an account ID, validated target, opaque transport-binding reference, and deadline. An exact validator rejects malformed, stale, non-canonical, non-public, accessor-backed, or extended open requests before binding lookup, secret access, or dialing. Each factory then resolves the binding from trusted provisioning storage and requires its account, protocol, and endpoint to match the request. Username and credential reference have no caller-supplied counterpart: the trusted binding is their only source. Per-operation requests contain no auth reference, so identity is bound once to the returned session. ImapFlow receives the literal address as `host` and the original hostname as TLS `servername`, with certificate verification, mandatory STARTTLS, logging disabled, and no ambient proxy. The first-party SMTP adapter owns the protocol state machine over exactly one direct or relay byte transport and owns exactly one physical authenticated provider connection per returned session. Secret loading can precede either handshake, but `auth_sent` must follow verified TLS. Cross-pair and invalid-target failures precede secret loading; certificate, hostname, missing STARTTLS, timeout, or reconnect failures may follow secret loading but must precede authentication. The executable open-request, target, tunnel-proof, and TLS-proof validators live in [`lib/mail/security.ts`](../lib/mail/security.ts). Deterministic ordering lives in [`lib/mail/testing/fakes.ts`](../lib/mail/testing/fakes.ts).

The executable syntax and address rules live in [`lib/mail/security.ts`](../lib/mail/security.ts).

### Sender-icon fetch policy

The mail surface shows sender favicons through the session-gated proxy route `/api/mail/sender-icon/<domain>`. This is a deliberate egress exception, and it is the only outbound fetch the mail surface performs from the Next app.

What leaves: sender **domains** only — the part of the first participant's address after the last `@`. The proxy performs a server-side DNS resolution and a TLS connection to that origin and requests exactly `https://<domain>/favicon.ico`. Message content, addresses, subjects, and account identity never leave.

When: once per domain. A validated icon is persisted to `/var/lib/brain/sender-icons` and re-served from there without another fetch (icons are cosmetic; staleness is acceptable). The store holds at most 2048 domains; an opportunistic LRU sweep drops the oldest beyond that, and an evicted domain is fetched again the next time it is seen. A miss is recorded on disk and re-tried no sooner than seven days later.

Guard chain: the same SSRF blocklist and DNS pre-resolution check as the unfurl route, shared via [`lib/unfurl-guard.ts`](../lib/unfurl-guard.ts) — private/special-use IPv4 and IPv6 literals (including IPv4-mapped forms), localhost, single-label hosts, and any name resolving to a private address are refused. The fetch is https-only with at most three redirect hops, each hop re-vetted by the full guard chain with no downgrade to http, under a five-second per-attempt timeout and a 256 KiB body cap. Served bytes are classified by magic numbers only (ICO, PNG, GIF, JPEG, WebP); SVG, HTML, and anything unrecognized become a negative result — consistent with the app-wide rejection of active SVG. The browser only ever sees the same-origin proxy URL, served with `nosniff`, `Cross-Origin-Resource-Policy: same-origin`, and the sandboxed mail-binary CSP.

### Production SMTP egress

The service has two SMTP byte transports and starts with at most one of them. Which one is a decision the operator writes into `/etc/brain/brain-mail.env`, read once at start by [`readOptionalSmtpTransportConfig`](../lib/mail/service/smtp-runtime-config.ts): `BRAIN_MAIL_SMTP_DIRECT_ENABLED=1` composes direct submission, `BRAIN_MAIL_SMTP_EGRESS_ENABLED=1` composes the Cloudflare relay, and both at once or any value other than `0`, `1` or unset refuses to start with `SMTP egress configuration is invalid`. With neither flag the service is receive-only, byte for byte as before either flag existed: no SMTP worker, no verifier, and an account payload that carries `smtp` is refused with `smtp_submission_unavailable` (503, not retryable) while the same payload without `smtp` connects.

**Direct submission is the primary transport.** The earlier decision that a direct DigitalOcean SMTP path was forbidden rested on the platform block of outbound 25, 465 and 587 that a read-only TCP preflight confirmed in 2026-07; that block still stands on DigitalOcean by default (re-measured 2026-09-27: 25, 465 and 587 time out while 2525 and 993 connect), so the rule is rescinded only as a rule: direct submission is what a host that permits the ports uses, and a host that does not asks its provider to lift the block or runs the relay. The direct path is the same first-party wire engine over a socket the service opens itself: [`DirectSmtpConnectionFactory`](../lib/mail/service/smtp-transport.ts) receives an open request that has already passed the exact boundary in [`security.ts`](../lib/mail/security.ts), dials the validated literal address from a complete-set DNS generation no older than five minutes, refuses the socket before any byte is exchanged if the observed peer differs from the signed literal, and hands the stream to [`smtp-wire.ts`](../lib/mail/service/smtp-wire.ts), which runs implicit TLS on 465 or mandatory STARTTLS on 587 with the original hostname as SNI and `rejectUnauthorized`, and sends AUTH only inside that verified session. The credential verifier on account save and the submission worker share one factory, so a host that is reachable at save time is the host delivery dials. The systemd unit needs no change for it: `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6` and the absence of `IPAddressDeny` already admit the outbound TCP that IMAP uses. The start record carries `"transport": "direct"` and nothing about the hosts it will dial.

The relay remains the alternative. It is a dedicated Cloudflare Worker that acts only as an authenticated WebSocket-to-raw-TCP relay and receives no SMTP password, hostname fallback, MIME metadata, or send instruction. Brain signs a fresh 256-bit Worker challenge together with protocol version and audience, the explicit `authenticated_byte_relay` route, exact validated literal address and family, port, target expiry, session, attempt, and deadline. The issued challenge remains trusted connection-local Worker state; the returned envelope must echo it exactly, and the Worker verifies the canonical payload with a constant-time HMAC comparison. A response signed for another WebSocket is rejected even inside the five-second challenge lifetime. The Worker consumes the challenge before independently rejecting non-public addresses and every port except 465 and 587, and only then opens one raw TCP socket with `secureTransport: "off"`. The relay protocol allows one TCP socket, no reconnect, no retry, a 60-second absolute deadline, frames no larger than 16 KiB, no more than 2 MiB total client-to-TCP bytes, no more than 128 KiB server-to-client bytes, one unacknowledged frame in each direction, and monotonic sequence numbers. The 2 MiB tunnel ceiling is not raised with the outgoing message cap, so a message with attachments that the direct path carries is refused at the relay until the relay's own budget moves. Production adds Cloudflare Access Service Auth in front of the challenge HMAC. The start record carries `"transport": "authenticated_byte_relay"`.

Health tells the two apart, and a receive-only service from a sending one, in one field: `sendTransport` is `direct` or `authenticated_byte_relay` when the flags composed an SMTP runtime and absent when they did not. Brain reads it to size what an agent's send from a custom-domain account may attach (section 13). `sendReadiness` still does not say it: it follows the send door, which exists whenever Gmail send is compiled in, so it reads `ready` with active accounts whether or not an SMTP runtime was composed, and the `egress_blocked` value the health contract still validates is not emitted by any code path today. That drift is recorded here rather than fixed in this slice. The other signals: the `transport` field on `mail_service_started` in the journal, and per account `capabilities.send` on `GET /v2/accounts`, which is true only while the account has `smtp` and the worker is started and healthy.

Enabling, verifying and rolling back either transport is documented in [`mail-egress-operations.md`](./mail-egress-operations.md).

## 8. Mailbox sync state machine

The protocol rules come from [IMAP4rev1](https://datatracker.ietf.org/doc/html/rfc3501), [IMAP4rev2](https://datatracker.ietf.org/doc/html/rfc9051), [QRESYNC](https://datatracker.ietf.org/doc/html/rfc7162), and [IDLE](https://datatracker.ietf.org/doc/html/rfc2177).

State:

| Phase | Durable data | Allowed next steps |
| --- | --- | --- |
| `idle` | Active cursor or no cursor | Claim a sync lease |
| `syncing` | Active cursor, resume cursor, lease | Advance, complete, fail, recover expired lease |
| `rebuilding` | Old active generation, staged new generation, lease | Advance new generation, complete, fail, recover expired lease |
| `backoff` | Active cursor, durable resume cursor, retry time | Claim only after retry time |

Cursor fields:

- `generation`
- `uidValidity`
- `highestUid`
- `highestModSeq`, nullable when the server lacks the extension

Commit protocol:

1. Claim a bounded worker lease.
2. Select the mailbox and record UIDVALIDITY on this specific lease. A resumed worker cannot reuse the previous worker's observation.
3. Resume the matching staged cursor or create a new generation.
4. Fetch changes in bounded metadata pages. Raw MIME is a separate bounded streaming operation.
5. Validate every page's count, UID, MODSEQ, flag, and vanished-UID fields.
6. Commit the fetched rows and the matching resume-cursor advance in one storage transaction. The storage boundary verifies exact equality between the page and staged cursor for generation, UIDVALIDITY, highest UID, and highest MODSEQ; a plain cursor compare-and-swap or two unrelated caller values are insufficient.
7. Advance only monotonically within the same UIDVALIDITY.
8. Publish the staged cursor as active only after the complete transition.
9. Keep the old active generation visible throughout a UIDVALIDITY rebuild.
10. Remove the old generation only after the new generation is active and no reader holds it.

A disconnect keeps the staged resume cursor and enters exponential backoff. An expired worker lease follows the same path. A stale attempt ID cannot advance or complete another worker's state. A new attempt cannot advance or complete until that attempt has observed the current UIDVALIDITY.

UIDVALIDITY is part of every remote message key. Reusing UID 7 under a new UIDVALIDITY creates a different identity. Flags and vanished UIDs apply only to their generation.

MODSEQ is either absent or a positive unsigned 63-bit decimal value as required by RFC 7162. Provider-controlled decimal strings, page arrays, flags, and counters are rejected before persistence when they exceed their protocol or resource bounds.

IDLE is a notification hint, not a source of truth. Restart IDLE before 29 minutes, then run a bounded sync. Polling remains the recovery path when IDLE is missing or disconnected.

[`imap-idle.ts`](../lib/mail/service/imap-idle.ts) is that rule as code. Once a pass has left an IMAP account's provider sync caught up, the scheduler hands the account to the IDLE supervisor, which holds one session per account: authenticated through the same DNS, binding and credential checks as every other session, INBOX examined read-only (EXAMINE, never SELECT, so it cannot clear `\Recent`), and nothing issued after that but IDLE and NOOP. The session's first act is to ask for one more pass, because the pass that opened it read INBOX before it was examined. An EXISTS, EXPUNGE or FLAGS update for INBOX leaves IDLE (a NOOP makes ImapFlow send DONE) and asks the scheduler for the same bounded pass the poll runs; IDLE is entered again after that pass. The server does not hold back an update that happens while that pass is pending: RFC 3501 5.3 has it sent between commands, and it is not repeated once IDLE starts again, so the session remembers it and asks for one more pass before it goes back to IDLE, however many arrived. The scheduler keeps the passes IDLE asks for at least five seconds apart per account, and hints inside that window fold into the one pass at its end, so a server that reports something every time IDLE starts costs a login every five seconds rather than one a second; its single loop keeps one pass per account in flight. Leaving IDLE has thirty seconds: a server that never answers DONE while it keeps the socket busy loses the session (`reason` `done_unanswered`), and the pass it was left for still runs. At `idleRestartMs` (25 minutes) the session leaves IDLE the same way, a pass runs, and IDLE starts again on the same connection. The update only asks for a pass and never writes the cache: every byte that reaches the cache comes through a pass on its own session, whose peer is proved through `unbind()`, which the IDLE session cannot use without giving up its socket. The password buffer is wiped as soon as the session is open, but ImapFlow's own string copy lives as long as the session does rather than until the next collection; section 4 says why process isolation is the control for those copies.

The 60-second poll stays on underneath. A server that does not advertise IDLE, a session that will not open, an IDLE that ends without its DONE and a connection that drops all fall back to it with one `mail_imap_idle_fallback` line (`reason`, the stable `errorCode` for a failed open, and `failureCount`, the failures in a row), and the account is asked again only after 1, 2, 4, 8 and 16 minutes, then every 30; a server without IDLE waits the 30 at once. The retry rides on the scheduler's passes rather than on a timer of its own, so a flapping server costs at most one attempt per pass. A session that completes a clean cycle resets the count, and so does one that lived longer than three minutes before it ended: a server that closes IDLE sessions on a schedule of its own then costs a minute of poll each time, not a climb to thirty. Pausing Mail, the module switch and shutdown stop the scheduler, and the scheduler's stop closes every session; an account that stops syncing loses its session on the next pass, and removal or a credential edit closes it first through the account removal guard. `BRAIN_MAIL_IMAP_IDLE=0` turns IDLE off and leaves the poll alone.

INBOX is the only mailbox the sync state machine above covers. One other mailbox is read, and only read: the Sent folder, for the new-senders screen (section 5, "The Sent folder on IMAP"). It has no generation, no lease and no rows in the cache. Two things touch it. The sync's own session, after its INBOX page is complete, asks `STATUS <sent> (UIDNEXT UIDVALIDITY)`, which selects nothing, and LIST again when its ten-minute memory of the folder is gone; that happens only while the screen has asked for a scan in the last two hours (so for up to two hours after the screen is switched off), it cannot fail the page it follows, because it waits a second and a half at most and never past what the session has left, and a server that refuses it or does not answer in that time is not asked again for ten minutes. And a scan session, which the scheduler may start at most once per fallback interval and never more than once a minute per IMAP account, after the visit's cache steps and only when the sync came back healthy: it opens only when that STATUS differs from the scan's cursor, the first walk is unfinished, there is no STATUS to go by and the folder has not just been found quiet, or six hours have passed since a scan session last read the folder. A scan session issues LIST if needed, EXAMINE on the Sent mailbox, at most one `UID SEARCH` and one fetch of `UID` and `ENVELOPE` for at most 250 messages, then closes; its whole durable state is one cursor per account in `senders.sqlite3`, holding the folder's UIDVALIDITY, the highest UID read and where the first walk stands. A UIDVALIDITY other than the cursor's, or a UIDNEXT at or below a UID the cursor has read, is not a rebuild of anything: the cursor is replaced and the walk starts again. A scan and a sync of one account never overlap, because one loop runs both, and a host that is refusing the sync is not asked a second question. A failed scan changes nothing a sync reads: the cursor stays, the sync's own backoff is untouched, and the next window asks again, for half the batch when it was the batch that failed.

Two clocks. Everything the scheduler in [`background-sync.ts`](../lib/mail/service/background-sync.ts) and the IDLE supervisor keep in memory (due times, the IDLE floor, the Sent scan's window, the armed timer, IDLE's backoff and a session's age) is on the monotonic clock, so neither a wall clock set back by NTP or a restored VM nor one pushed forward stops or bunches the sync. The provider backoff the message cache keeps (`retry_at` in `background_sync_control`, 30 seconds doubling to 30 minutes after failed syncs) stays on the wall clock, because it is durable and has to hold across a restart, which a monotonic reading cannot. A clock set back used to hold an account that was already resting for the jump plus what was left of its rest. No failure sets `retry_at` further off than the 30 minutes, so `beginSyncAttempt` reads one further off than that as set before the clock moved: the account rests 30 minutes from now, and that time replaces the stored one, so the next attempt and a restart count from the same moment. An hour's jump back therefore costs a resting account at most 30 minutes, whatever was left of its rest; a rest the jump leaves within 30 minutes is kept as it is, an account that was not resting is not affected, and a forward jump only ends a rest early.

The executable transition rules live in [`lib/mail/sync-state.ts`](../lib/mail/sync-state.ts).

## 9. Submission state machine

SMTP Submission follows [RFC 8314](https://datatracker.ietf.org/doc/html/rfc8314) and the SMTP command model in [RFC 5321](https://datatracker.ietf.org/doc/html/rfc5321).

State:

| Phase | Meaning | Automatic SMTP retry |
| --- | --- | --- |
| `queued` | Immutable MIME is durable and not claimed | Yes |
| `submitting` | One worker holds a lease | No second worker |
| `retry_wait` | Failure is known to be before delivery risk | Yes, after backoff |
| `delivery_unknown` | Server may have accepted DATA | Never |
| `sent_copy_pending` | SMTP accepted, IMAP Sent copy is not confirmed | Never resend SMTP |
| `sent_copy_unknown` | APPEND may have succeeded but no UID was confirmed | Never retry APPEND before reconciliation |
| `sent_copy_failed` | SMTP delivered, but a permanent APPEND rejection prevents a Sent copy | No automatic retry |
| `sent` | SMTP accepted and Sent copy metadata stored | No |
| `partially_sent` | At least one recipient accepted, at least one rejected, and Sent copy stored | Never retry the original envelope |
| `failed` | Permanent rejection | No |

`buildOutboundRfc2822` writes one of two shapes. With no attachments it is the
single `text/plain` part it has always been, byte for byte, because every Sent
copy and every replay check compares those bytes. With attachments it is
`multipart/mixed`: the text part first, then one base64 part per file carrying
`Content-Disposition: attachment` with the RFC 5987 filename form the download
path already emits. The boundary is derived from the immutable Message-ID
(`multipartBoundary`), not from randomness, because `draftMatchesSubmission`
rebuilds the whole message and compares it to the stored one.

A send carries who wrote it. `origin: "mcp"` adds the header `X-Brain-Agent:
mcp` after `MIME-Version` and before the content headers, so the header block
keeps one deterministic order across replays. With the owner's toggle on,
`agentLine` appends one last body line, `Sent by an agent through Brain.`, and
only for an agent's message. A message a person typed carries neither.

The origin is stamped by whoever took the request, never read off a body. The
MCP tools write the literal `"mcp"` and their schemas refuse the field as an
unknown argument; `app/api/mail/send/route.ts` writes the literal `"app"` over
whatever the browser posted. That is what makes the header worth filtering on:
nothing a caller can say puts an agent's mark on the owner's own message, or
takes it off an agent's.

Both shapes are written as buffers end to end, and only one message is built at
a time for the whole process. A send at the attachment cap holds the decoded
files and the finished message together, so two overlapping builds would cross
the `MemoryMax=296 MiB` contract. Every build stands in one in-process queue,
a person's, an agent's and a draft's alike.

`MailSendOperation.threadId` is the provider's own thread for the Sent copy. It
fills only on an accepted provider delivery, which means Gmail. First-party
SMTP acceptance issues no provider ids, so on an IMAP account the field is null
for the life of the operation and not merely until the next poll. A reader that
joins a Sent-row caption on it has to treat an IMAP operation as no caption
ever, rather than retrying until one appears.

### The agent send path

An MCP tool reaches the mail service the way the browser routes do, through
`createBrainMailClient()` in process over the Unix socket. It never calls
`/api/mail/*`. Those routes are same-origin gated for the browser and carry no
bearer, so an agent reaching them would be refused by a check that was never
about the agent. Nothing in `lib/mail/service/**` knows an MCP call from a
browser one beyond the `origin` field above.

The app's name never enters the service. `verifyMcpBearerToken` answers a
client id and the name the owner approved lives in Brain's own OAuth state, so
pushing it down the socket would put Brain-side prose into an artifact whose
whole design is that it holds mail and nothing else. The service takes
`origin: "mcp"` and no more. Brain keeps `{ operationId, accountId,
clientName }` in `agent-sends.json` under `BRAIN_MCP_STATE_DIR`, capped at 200
entries with the oldest dropped, and `GET /api/mail/agent-marks` resolves each
unresolved mark once through `getSendOperation`, caching the `threadId` back.
The Sent-row caption is that join, which is why the paragraph above about a
null `threadId` decides whether a caption can ever appear.

The 10 MiB outgoing attachment cap is this path's own limit and it is set by
memory, not by a provider. `MAIL_SEND_ATTACHMENT_LIMITS.maxTotalBytes` is the
one number every other outgoing cap derives from, and §11 records the
measurement behind it. One MIME build at a time for the whole process is the
other half of that contract: a send at the cap holds the decoded files and the
finished message together, and two overlapping builds would cross
`MemoryMax=296 MiB`. Brain takes the same turn on its own side before it reads
a byte, so at most one encoded body exists above the socket as well.

The request fingerprint (`fingerprintMailSendInput`) is a SHA-256 over exactly
the caller's own submission, in this order:

- account ID
- send mode
- To, Cc and Bcc
- subject
- body text
- in-reply-to message ID
- origin, `app` or `mcp`
- the recipient-visible agent line flag
- each attachment's filename, MIME type and base64 length

The three newest inputs are appended, never reordered, so a fingerprint stored
before they existed keeps meaning what it meant. An attachment contributes its
base64 length rather than its bytes because the raw MIME's own SHA-256 is
compared field by field on every replay, so the content is already covered.

Operation ID, idempotency key, provider kind, created-at and the built message
are not fingerprint inputs. They are immutable fields of the queued record,
compared field by field on every replay by `assertImmutableIdentity`, so a
second submission that reuses an operation ID with anything else changed is
refused rather than deduplicated.

The service also assigns a durable creation time. That timestamp is immutable record metadata, but it is explicitly outside the request fingerprint because a lost-response replay cannot reproduce it.

The raw MIME blob is written before the queue record becomes claimable. A retry uses the same bytes and Message-ID.

The Unix-socket queue request requires a caller-generated idempotency key. The service computes a fingerprint over every caller-supplied immutable queue field. Server-generated metadata such as durable creation time is deliberately excluded, so reconstructing the same request after a lost response returns the existing operation when key and request fingerprint match. Reusing the key with different caller content or reusing an operation ID with another key fails closed. Brain can look up the result by idempotency key before deciding whether to retry.

The first-party SMTP wire adapter must await a worker callback after parsing the server's `354` continuation and immediately before writing the first DATA byte to its one physical session socket. That exact boundary is why PR0 does not select a high-level Nodemailer transport. The callback persists `deliveryRisk: possible` with compare-and-swap. The adapter is not allowed to emit an accepted result until the callback succeeds. The state machine rejects accepted outcomes without the mark and accepts only the final `250` response to DATA. A connection loss after the mark enters `delivery_unknown`. A response arriving after the worker lease expires is rejected and recovery enters the same safe state. Automatic retry is forbidden because SMTP does not provide a portable exactly-once transaction. Manual reconciliation can search Sent and the target mailbox by Message-ID, but its product flow is deferred.

SMTP recipient acceptance is not all-or-nothing. The adapter persists an exact partition of the immutable envelope into accepted recipients and rejected recipients with stable response codes. When at least one recipient accepted DATA, the original envelope is never retried automatically, even when another recipient received a transient rejection. The final record remains visibly partial so a later product flow can offer a new send addressed only to selected rejected recipients.

An SMTP `250` response enters `sent_copy_pending`. Appending the same immutable MIME to the configured Sent folder is a separate retry loop. An IMAP APPEND failure cannot return the record to the SMTP queue. A definitive retryable tagged rejection schedules only APPEND. A permanent tagged rejection enters `sent_copy_failed`.

The first-party IMAP APPEND adapter must await a durable callback after the continuation response and before the first APPEND literal byte. ImapFlow remains the sync/fetch adapter and is not used for this exact barrier because its documented `append()` API exposes no continuation callback. A disconnect after the mark enters `sent_copy_unknown`. It does not retry APPEND until reconciliation by Message-ID confirms whether the server stored the copy. A tagged `OK` without UIDPLUS also enters `sent_copy_unknown`: storage is known, but the UID must be discovered by Message-ID or a unique marker. This prevents duplicate Sent copies after a lost APPEND response and supports providers that omit APPENDUID.

The executable transition rules live in [`lib/mail/send-state.ts`](../lib/mail/send-state.ts).

Ownership between the legacy provider outbox worker and the first-party SMTP worker is decided exactly once. Inserting an IMAP-provider outbox row creates its `smtp_submission_state` row inside the same SQLite transaction, so the operation is SMTP-owned before any worker can list it. The legacy outbox compare-and-swap refuses every IMAP-provider row, and the legacy runnable queries exclude SMTP-owned rows, so the two workers can never claim the same operation. The SMTP worker in [`lib/mail/service/smtp-worker.ts`](../lib/mail/service/smtp-worker.ts) claims with the persisted lease transitions above; restart recovery is the expired-lease reclaim path, and a lease that reached the DATA barrier recovers only into `delivery_unknown`.

Outcome-grade transitions mirror onto the public outbox row in the same store transaction: reaching SMTP acceptance mirrors as `sent`, a permanent rejection as `failed` with a legacy-safe error code, and an ambiguous DATA handoff as `delivery_unknown`. Claim and retry churn stays private to the state row. Reconciliation searches the account's Sent mailbox by the immutable Message-ID: a hit resolves `sent_copy_unknown` (and `delivery_unknown`) to `sent`, a definitive miss returns only `sent_copy_unknown` to the safe APPEND retry loop, and a miss after `delivery_unknown` proves nothing and never re-sends. Transient SMTP retries stop permanently at the attempt cap in `send-state.ts`.

## 10. MIME and rendering boundary

Current repository-staged Gmail receive pipeline:

1. Read advertised RFC822 size before fetch when available.
2. Stream raw MIME through the dedicated fetch port into a bounded temporary blob while hashing it.
3. Stop before retaining a chunk that would cross the raw or aggregate temporary-byte limit.
4. Hand only the verified blob descriptor and a fixed budget to the isolated parser worker.
5. Parse with the streaming MailParser API under concurrency, deadline,
   decoded-byte, part, depth, address, DOM-node, DOM-attribute, and memory
   limits. Those streaming counters run before retaining each bounded chunk,
   part, or node rather than only after a complete parse.
6. Exact-project and validate the worker response, including descriptor
   hashes/sizes, bounded attachment count, and aggregate decoded bytes. At this
   post-parse boundary, inspect candidate raster container metadata and enforce
   cumulative decoded-pixel and frame limits before persistence or browser
   decode.
7. Store sanitized render data separately from the original raw MIME hash.
8. Fetch each referenced, verified CID raster through the authenticated Brain
   attachment proxy in the parent document, validate exact response headers,
   convert it to a short-lived `blob:` URL, and render HTML in a sandboxed
   iframe with the strict reader CSP. The sandbox grants only `allow-same-origin`
   because Chromium otherwise rejects the parent-created `blob:` URL; it does
   not grant scripts, forms, navigation, popups, downloads, or any other
   capability. Separate browser gates permit at most two full-content workflows
   and two CID fetches across the whole thread. Newer messages enter the body
   gate first, and the 30-second body deadline starts only after admission, so
   time spent waiting behind an older message cannot create a false timeout.

Remote images, stylesheets, fonts, media, frames, forms, scripts, SVG, MathML, and active embeds are blocked. Protocol-relative URLs are remote. `data:` and `javascript:` resources are blocked. The sanitizer retains bounded presentation rules from inline declarations, supported selectors and viewport-width media queries. It scopes those selectors to the message. URL-bearing, executable, layout-escape, and obfuscated CSS is discarded. A strict `cid:` reference may resolve only to an inline PNG, JPEG, GIF, or WebP attachment from the same message after MIME magic, container dimensions, frame geometry, aggregate byte, pixel, and frame verification. Explicit `Content-Disposition: attachment` is never promoted; a common CID part with no disposition may be normalized to inline. Admission counts `width × height × frames` and accumulates decoded pixels and frames across every inline part in the message.

SVG, HTML, PDF, office documents, and unknown types are downloads. The server sets attachment disposition, `X-Content-Type-Options: nosniff`, same-origin CORP, an inert attachment CSP, a safe generated filename, and a private no-store policy. Original sender filenames are metadata only. Blob URLs are revoked on reader cleanup; queued and active CID requests are abortable.

The reader also previews two kinds of attachment without leaving Brain, and reads them from that same route, whose handler and headers are unchanged. A JPEG, PNG, GIF or WebP of at most 15 MiB and a PDF of at most 30 MiB (`classifyAttachment` in `lib/mail/attachment-preview.ts`) are square tiles under the letter that open a full-window viewer; every other type, or a larger file, keeps its download chip. What keeps SVG, HTML and every other active type out of a preview is that classifier, which reads the parsed MIME type (case-insensitively, never the filename) and admits only those five; browsers do not sniff SVG, so nothing downstream would turn a mislabelled one into a picture. An inline image the body already draws through its `cid:` reference is not listed a second time; one the body cannot draw stays listed.

Every preview download shares the body's budget. The service streams at most two attachment downloads at once (`concurrentFetchStreams`) and answers a third with 409 `capacity_exceeded`, with no queue, so the tiles, the viewer and the PDF never point the browser at the route directly. Each letter has an `AttachmentBlobStore` (`lib/mail/attachment-blobs.ts`) that downloads through `mailCidFetchGate`, the same two-slot gate the body's inline images use: a picture the viewer shows goes ahead of the body's images, a tile goes behind them, and a queued tile download the viewer asks for moves up (one already under way is shared, not restarted). The body queues all of its inline images at once, so a tile never takes a slot between two of them. A download is verified header by header exactly as an inline image is (`isVerifiedAttachmentResponse`, then the blob's size and type), asked again twice after a 409 whose code is `capacity_exceeded` for a slot held where the gate cannot see it (another tab, an agent, a download the service is still releasing), any other 409 failing at once, and kept once: the tile's thumbnail, the viewer's picture and the PDF read the same blob, and the store aborts what is in flight and revokes every blob URL when the letter leaves. The letter keeps each preview's compressed blob until then, which is the price of downloading it once: reopening a picture or moving back to it costs no second download. A tile starts its download when it comes within 200px of the reader's visible part, reads the picture's size from an `<img>` load of the blob URL (the header, not the pixels), and decodes only the picture's centred square at the tile's size into a canvas of at most 448 × 448, never larger than the picture itself; a strip past 8:1 either way, or an engine without a cropping and resizing `createImageBitmap`, shows the blob in an `<img>` instead. The viewer shows the whole picture from the blob URL.

A PDF's bytes come from the same store, checked against the 30 MiB cap before pdf.js (`pdfjs-dist`, Apache-2.0) sees them. The viewer loads pdf.js with a dynamic `import()` on the first PDF, so the app's bundle does not carry it. Each document runs in a same-origin module worker of its own, emitted by the bundler from the package's worker file and terminated with the document when the viewer moves on or closes, or as soon as the document fails. It is opened with XFA off, WebAssembly off, no `FontFace` added to the page, embedded images refused past 2^26 pixels and only errors logged; pdf.js 6 has no eval path to switch off. Pages are drawn to canvases only, at a pixel ratio of at most 2, never past 2^24 pixels a page nor 16,384 pixels a side (a taller or wider page is drawn at a lower resolution): no text, annotation, form or link layer, and no scripting. A page is measured (its size, no pixels) when it comes within a viewport of the visible part and released beyond two; of the measured pages, the ones nearest the page being read get canvases, at most eight holding at most 2^26 pixels between them, and pdf.js paints at most four at a time. The rest stay placeholders until the reader comes closer. The scroll lays out at most 1,000 pages and offers "Download to read the rest" after them, and holds a page's box within 20:1 either way. No cMap or standard-font URL is configured and WebAssembly is off, so a PDF that relies on a non-embedded CJK font or a JPEG 2000 image draws without it; Download is always beside the preview. A fetch failure or an unreadable file says "Couldn’t open this file", and an encrypted one "This PDF is password protected", each with Download.

Links remain inert destination metadata inside the message. On load the reader validates each stored address (including cached letters), makes the link keyboard-focusable, and handles a user's click or Enter from the parent. An absolute HTTP(S) address opens in a separate tab with no opener or referrer. A mailto address invokes the browser's mail handler. The frame keeps its existing sandbox and CSP.

Remote images are served to the reader only from the server-side privacy cache; the browser never contacts a third-party host. The cache is populated on two paths. The background path prefetches images for a small stable cohort of the newest Inbox messages on the sync schedule, deliberately detached from any open event, so a tracking pixel in those messages observes only the server address and sync timing. The on-open path is an owner-approved trade-off with Gmail-web semantics: opening a message records a durable content demand, and the server then fetches that message's images through the same SSRF-validated, budgeted fetcher. The sender's tracking pixel can observe the server's IP address and approximate open timing for messages the reader actually opens — accepted so opened mail renders with images — while the reader endpoint itself stays cache-only and never triggers an origin request.

The on-open fetch starts the moment it is approved, not when the scheduler gets round to it. A demand on a message whose body is already cached, and a ready commit of a body that references images, each start a drain of that message's pending images — detached from the response, serialised per message, deduplicated per image, bound to the account's lifecycle. The scheduler's own pass stays as the backstop: cohort messages the drain never saw, transient failures whose retry window has passed, rows left over from a restart. For a while the drain did not exist and the demand only marked the message eligible; the images waited for a scheduler pass that ran only after the provider sync step reported no more pages, and a provider mid-history-walk or failing outright held them back for tens of seconds while the reader, polling a cache-only endpoint, gave up. The prefetch step now runs on every scheduler page, whatever the provider said. At most two drains run at once across the process: the reader opens a thread's messages together, and without a ceiling a long thread would dial that many origins at the same time, each able to buffer a message's whole image budget. The reader also asks again: after a run of cache misses it re-POSTs the message-content request, which re-records the demand and starts the drain over. Body and images draw on one counter — three message-content POSTs per open, however they are split — and the image load deadline runs from the last answer rather than from the open. The reader endpoint answers 503 for an image the cache does not hold yet, 404 for one it has no live row for, and 410 for one it has refused for good (a blocked tracker, a spent raster budget), so the reader re-asks once for a missing row and never for a refusal.

Bodies arrive ahead of the open; their images do not. The background path fetches the bodies of each account's body cohort, its 200 newest Inbox messages from the last 30 days (`privacyPrefetchMaxMessagesPerAccount`, `privacyPrefetchMaxAgeMs`), through the same fetch, the same parser worker and the same limits as an open, so opening any of them renders from disk with no provider round trip. A message whose thread the provider sizes past 4 MiB (`privacyPrefetchMaxThreadBytes`) is the exception and waits for its open: a letter that size is mostly attachment, the parse of it is the service's heaviest moment (§11), and a few of them would fill the byte budget on their own. The size is the one the sync already holds, the sum over the thread, so a very long conversation waits for its open too, and so does one the provider gave no size for. The image cohort above is only the prefix of it that the background path always had: the three newest of those messages from the last seven days (`remoteImagePrefetchMaxMessagesPerAccount`, `remoteImagePrefetchMaxAgeMs`). Every other cohort body is on disk with its images pending until a reader opens it, so the larger body cohort lets no more tracking pixels see the server than the three-message one did. §5 says what the bodies cost on disk and how the byte budget bounds them.

The body prefetch works through the cohort newest first, the order the byte budget keeps bodies in, and keeps two bodies in flight per account. The design proposed the newest twenty first and then the rest from the oldest up; against a budget that gives up the oldest first, that order downloaded bodies only to evict them, so newest first replaced it. The fill stops where the budget would start taking back what it fetched: at the budget it claims only a letter newer than the body it would evict next, and never one older than a body it has already evicted, unless it fits the room and is newer than the oldest body the account keeps. Room is what the account holds below the budget while none of its work is on its way, the owner's or the prefetch's, since a body on its way is not in the count yet: an evicted body fits once what it held when it went does, and an older letter once its thread's size does. The first version of this took back whatever fit, and a body older than everything kept was then the next to go: each letter that landed evicted a body the room had just refetched. Newer than the oldest kept, a body is not the next to go. So an evicted body comes back only past a body a draft or an open is holding, and one older than everything kept stays out, as the budget chose; its open fetches it. A letter whose size the thread undersold is fetched once, evicted, and then known. While the drafts cannot say which letters they answer, it evicts nothing and claims nothing. A scheduler step claims the first two, and each body that lands claims the next and checks the budget, so filling the cohort takes no scheduler pass of its own: a body the prefetch finishes wakes nothing, where an owner's open and its commit each wake the scheduler.

An owner's open comes first. The parser queue has two slots, the two connections the parser socket accepts, and prefetch work takes one at most, behind every owner request: an open starts ahead of queued prefetch work, and opening a message the prefetch has queued moves it into the owner's lane at once, even out of a wait for its turn or a retry. When an owner's request would still wait because the other slot is an owner's too, as a thread of two uncached letters does, the running prefetch gives its slot up: it is aborted, its claim is voided, and it goes back to the head of its line. It keeps the slot until its run has let go of the provider and the parser, since the parser socket counts a connection until its worker exits. The slot was once freed at the abort, which let a third fetch and parse start beside the two still winding down: the socket dropped the owner's connection and the letter failed. What an owner waits for is that wind down. A letter the owner opens while the prefetch is fetching it becomes the owner's, to the run under way too, so it is never the one given up for the owner's next letter. A worker whose client hangs up, as a displaced prefetch does, stops its parse and exits there: it used to parse on for nobody after the message was in, and the socket, counting it until it exited, dropped the owner's connection. It hears the hang-up between the steps of a parse, so a sanitize already under way, synchronous and on a large HTML part the longest step (105 to 155 ms here, and with the parser unit's 20% CPU quota emulated a worker took 1.2 to 2.3 seconds from the hang-up to its exit, 2.4 to 3.7 at half and a third of that quota), runs to its end first. The client therefore does not answer an aborted parse until that worker has closed the connection: it half-closes, which is the hang-up the worker stops at, writes nothing more, and reads until the worker's side closes, for two seconds at most (`WORKER_LET_GO_DEADLINE_MS`) before it destroys the connection. The run, and with it the queue slot, lasts as long as the worker does. The client used to destroy the socket at the abort and answer at once, and under the quota the sanitize outlasted both re-parse waits below, so the owner's letter was dropped three times and failed. What is left is the moment a worker takes to exit after it closes its socket (2 to 3 ms here), during which the socket still counts it and closes a connection made past its limit without a word: the runner parses the message again from disk after 100 and 400 ms (`DROPPED_PARSE_RETRY_DELAYS_MS`) rather than record a failure the reader would show. A worker that outlasts the two seconds is another matter: its client has answered, the queue has given the slot to the owner's letter, and the socket still counts the worker. Both short waits can end inside that, and since a parser failure is not retried (below), the third drop ended the open of a healthy letter half a second after it began. An owner's letter therefore waits once more, 2.5 seconds (`OWNER_LAST_DROPPED_PARSE_RETRY_DELAY_MS`), longer than the let-go itself, and its fourth and last try comes three seconds after its first drop and five after the hang-up. The reader shows the letter as loading throughout, since the lease is still held. The wait ends with an abort and is not taken when the lease would not outlive it. The prefetch keeps the two short waits, as nobody is waiting for its letter and an open takes it up again. `mime-parser-linger.test.ts` runs the shipped worker bundle as a process of its own behind a socket that counts as the unit does, and holds the client to that. A worker that dies before answering looks the same, so a message that kills it is parsed three times by the prefetch and four by an owner before it fails. Nobody's attempt at such a letter is retried. A failure that brought the parser down or ran it out of time (`MAIL_PARSER_FAILURE_CODES`) ends the queue's work on the letter after its first attempt, the prefetch's and an owner's alike. The prefetch is never offered it again, where it used to come back every five minutes for good, twelve parser processes and four downloads a claim. An open fetches it once and parses it four times at most, and the reader is then told the letter cannot be shown: the row stays a transient failure, which is what lets the next open claim it, and the content answer reads `permanent`, because `transient` is what the reader asks again on. An open used to take the queue's four attempts, twelve parses an ask, and with the reader's three asks thirty-six an open. The prefetch takes nothing from the admission ledger the download routes use. It took one of the two `concurrentFetchStreams` once, and the reader, which fetches a letter's pictures two at a time, found one taken for the whole of a fetch and lost the second picture to a 409; its own bound is its single slot. The body streams from the provider into `content-incoming/` without the blob store's lease, which every attachment and picture read on every account waits for, and the lease is taken only to publish it.

On an IMAP account each prefetch fetch is a session of its own, DNS to LOGIN, so the prefetch there takes one body every five seconds: the first fill of two hundred takes about seventeen minutes at twelve logins a minute at most, and afterwards only new mail is fetched. Holding several bodies to one session would save the logins themselves; it belongs in the session factory, where IMAP IDLE now lives. An owner's fetch never waits for that pacing. The Mail switch stops the prefetch as one of its workers: nothing more is claimed, and queued, waiting and running prefetch work is aborted and dropped, its claims given back, along with the image drains prefetch commits started, whether dialing or waiting for a drain slot. The stop returns once all of it has let go. An open is the owner's and the switch leaves it alone: one that lands on a prefetch the stop is dropping runs again as the owner's once that has wound down, and one that lands on a prefetch's image drain takes it over and drains the letter again after it, for images that drain could not take or never reached. A restart voids the leases the last process left, so an open of a body it was fetching claims it at once, and clears what it was receiving into `content-incoming/`, however recent, since no fetch of the new process has started on that account yet. A prefetched body's images drain only if it is in the image cohort. A service that last ran the three-message cohort comes up with those three bodies kept and fills the rest at the same two a step: no body is fetched twice and no step claims more than two.

A body that is not cached when the reader opens it is announced when it is. Each ready commit puts a `content_ready` record with the message id into the change feed (section 4), and the tab holding that message open fetches it once, the moment the event arrives, instead of at its next poll. The polls, their backoff and the 30-second deadline stay underneath as the fallback for a feed that is down or an event that was lost; a failure is still only learned by polling, because the feed announces ready bodies and nothing else.

The worker process, patched streaming MailParser/MailSplit limits, sanitizer,
disk-backed cache, attachment streamer, and malicious corpus are implemented in
the MIME content slice. The worker cannot share an OS identity, credential
mount, network namespace, or database access with the transport edge. Content
format version `10` reparses older bodies before reader use so previously
opened messages also gain the updated image and stylesheet handling. Verified inline CID raster rendering and private downloads are
implemented; remote images render from the server-side privacy cache as
described above.

## 11. Executable resource budget

The constants in [`lib/mail/security.ts`](../lib/mail/security.ts) are the source of truth.

| Resource | Limit |
| --- | ---: |
| Accounts | 7 |
| Incoming raw message | 40 MiB |
| Outgoing raw message | 17 MiB |
| Outgoing attachments | 10 MiB total, 10 files |
| Relay frame | 16 KiB |
| Relay client bytes | 2 MiB per tunnel, including SMTP/TLS overhead |
| Relay server bytes | 128 KiB |
| Relay session | 60 seconds |
| Headers | 256 KiB |
| HTML text | 1,048,576 characters |
| Plain text | 2,097,152 characters |
| MIME parts | 256 |
| MIME nesting depth | 32 |
| Parsed addresses | 200 |
| Messages per sync page | 50 |
| Concurrent IMAP fetch streams | 2 |
| Concurrent MIME parsers | 2 |
| Concurrent SMTP submissions | 1 |
| DNS answers per generation | 16 |
| DNS generation lifetime | 5 minutes maximum |
| Flags per message | 64 |
| Vanished UIDs per page | 2,000 |
| Mailboxes per account | 256 |
| Active IMAP connections | 14 (two per account) |
| Concurrent IDLE sessions | 7 (one per IMAP account) |
| Sent-folder scan on IMAP | at most 1 session per account per fallback interval and per 60 s, only when the folder has something to read, and once in 6 h whatever its STATUS says; 250 envelopes a session |
| Sent-folder first walk | 5,000 newest envelopes per account |
| Queued submissions | 100 |
| Cache | 2 GiB / 100,000 messages |
| Message bodies | 48 MiB per account, least recently sent or opened evicted first |
| Body prefetch cohort | 200 newest Inbox messages from the last 30 days per account, newest first |
| Body prefetch size | threads up to 4 MiB as the provider sizes them; larger or unsized ones fetch on open |
| Body prefetch in flight | 2 per account, 1 parser slot across the process, given up to an owner |
| Body prefetch on IMAP | 1 fetch every 5 seconds per account |
| Background image cohort | 3 newest Inbox messages from the last 7 days per account |
| Aggregate temporary data | 128 MiB |
| SQLite WAL | 64 MiB |
| Open file descriptors | 256 |
| Decoded MIME | 80 MiB |
| Sanitized DOM | 50,000 nodes / 200,000 attributes |
| Inline raster | 8 MiB encoded per part / 12,000,000 cumulative decoded pixels / 100 cumulative frames per message |
| IDLE restart | 25 minutes |
| Worker lease | 5 minutes maximum |
| Process memory | `MemoryHigh=232 MiB`, `MemoryMax=296 MiB` contract |
| Process CPU/tasks | 35% CPU quota / 32 tasks contract |
| Parser memory | `MemoryHigh=128 MiB`, `MemoryMax=192 MiB` contract |
| Parser CPU/tasks/FDs | 20% CPU quota / 8 tasks / 64 file descriptors contract |

The two IMAP connection rows are written per account in `security.ts`, so they follow the account cap. They are design targets, not enforced limits: `MailSystemAdmissionPort` is not wired to the IMAP sessions, so nothing refuses a connection past them. The one-session-per-account IDLE figure holds because the supervisor keeps one per account by construction, not because a counter checks it. IDLE (section 8) adds exactly one long-lived connection per custom-domain account, held from the end of its first caught-up pass until Mail is paused, the account stops syncing or the connection drops, on top of the short working sessions a pass, a message fetch or a thread mutation opens and closes. A Gmail account holds none. A host that caps concurrent sessions per user sees that one extra; `BRAIN_MAIL_IMAP_IDLE=0` gives it back and leaves the account on the poll.

The Sent-folder scan (sections 5 and 8) adds no connection that stays, and none at all for a folder nothing has been sent to: the sync's own session asks the folder's STATUS, and a scan opens a short working session of its own only when that says there is something to read. It is opened by the scheduler's one loop after that account's sync has closed its own, so the two are never open together and the most the scheduler holds for an account at one moment is still IDLE plus one. Counted over time, a quiet custom-domain account at the default interval logs in 60 times an hour for its sync and four times a day for the scan, the six-hourly session that does not take the STATUS on trust, where the first version of the scan made it 120 an hour; at the five-second floor of the interval it is 720 and the same four a day, where it was 1,440. A letter sent from another client costs one login, the first walk of a folder one a minute for at most twenty minutes, and a server that refuses the STATUS, does not answer it in a second and a half, or answers it stale, at most six an hour. An account that lists more than 256 folders costs one login to hear it and none after. A throttling host that answers LOGIN like a wrong password parks an account for reauth, which is why the count matters. The two scan rows are `IMAP_SENT_SCAN_BATCH` and `IMAP_SENT_SCAN_FIRST_RUN_CAP` in [`sync-adapter.ts`](../lib/mail/providers/imap/sync-adapter.ts), beside the adapter's page sizes rather than in `security.ts`, and both are enforced there: a page with more envelopes than were asked for is refused, and the cap counts what the walk asks for, so a first run never fetches more than it.

The two outgoing rows are set by the process contract three rows above them, not by what a provider would accept. `MAIL_SEND_ATTACHMENT_LIMITS.maxTotalBytes` is the one number: 10 MiB of decoded attachments per message.

The figure has moved three times. It was 10 MiB on a measurement that stopped at the MIME build, then 5 MiB on 2026-09-15 when the whole path was measured and the enqueue turned out to be the peak: the row held the finished message as JSON text, so a send materialised it twice more after the build, once as `rawRfc2822Base64Url` on the submission record and once as `JSON.stringify`'s copy of that string. Schema 3 moved the message into the `raw_rfc2822` BLOB beside the JSON and neither copy exists any more, which took the cap to 8 MiB. 10 MiB still missed the old contract by a mebibyte at the enqueue, so the contract moved instead: the unit now carries `MemoryHigh=232M` and `MemoryMax=296M`, and 10 MiB is measured against that.

[`scripts/lib/mail-outbox-memory-probe.ts`](../scripts/lib/mail-outbox-memory-probe.ts) is that measurement. From a working tree it runs as `node scripts/mail-outbox-memory-probe.mjs`, which bundles it and runs the bundle at the cap that ships; `pnpm build:probe` writes the same bundle into the release as `bin/mail-outbox-memory-probe.mjs`, so the droplet takes the reading with plain node against the contract that actually applies to it. It reports `process.resourceUsage().maxRSS`, one process per stage, because the mark is a high-water mark over a whole process and stages that never coexist would otherwise add up into a peak that never happens. The request body is written by a separate step, so the client's own copies never land on the service's mark, and the payload is low-entropy on purpose. Three runs each, worst run shown, Node 22 on darwin against a 35.8 MiB bare-node baseline:

| Attachment payload | Through the build | Built and enqueued | Read back to deliver | Drain of twenty |
| ---: | ---: | ---: | ---: | ---: |
| 9 MiB | 149.4 MiB | 177.9 MiB | 68.6 MiB | 176.9 MiB |
| 10 MiB | 160.3 MiB | 191.8 MiB | 71.4 MiB | **197.2 MiB** |
| 11 MiB | 170.2 MiB | 204.4 MiB | 74.5 MiB | 210.3 MiB |

The read-back column stops where the provider starts. The drain column is the worker's own pass over a backlog, through the body the Gmail adapter builds, and it is flat in the depth of the queue:

| Backlog at 10 MiB | One pass |
| ---: | ---: |
| 20 (the default batch) | **197.2 MiB** |
| 100 (`maxQueuedSubmissions`) | 195.7 MiB |

That it is flat is the point: the listing carries identities and the worker reads one message at a time. Before that, twenty rows at the 8 MiB cap of the day held 219 MiB of message and measured 274 MiB resident, past the `MemoryMax` of the day. The level came down with the Gmail body too: built into one buffer a chunk at a time rather than `JSON.stringify`'d, which took the same twenty-deep pass from 206 MiB to 154 MiB at that cap.

The worst column of each row is the one the contract has to hold: `MemoryHigh=232M` and `MemoryMax=296M` in `ops/brain-mail.service`, and the bar is `MemoryHigh` less 15 MiB — 217 MiB — which is the room the service's own resident set needs above a bare node. It applies to every run of every stage, not to the worst stage alone. 10 MiB holds it with 19.8 MiB to spare, at the drain rather than at the enqueue, because the transport's cost per delivery overtook the enqueue's once the message stopped being copied into the row. 9 MiB holds it by 39.1 MiB and 11 MiB by 6.7 MiB, so 11 is headroom above this cap rather than the next cap. The deliver read-back is a later turn in the same process and never overlaps the build, so its own peak is not additive.

Every other outgoing cap follows from that number. Base64 at 76 columns multiplies a payload by 1.3684, so 10 MiB of files becomes 13.68 MiB of MIME parts. The text part costs more than its own limit, which is the term the first version of this arithmetic missed: `normalizeLineEndings` turns every line break into CRLF before the part is encoded, so the worst 1 MiB body — one made of nothing but line breaks — is 2 MiB before base64 and 2.74 MiB after it. The headers cannot reach their own 256 KiB from this composer: a hundred recipients at 254 bytes, a 998-byte subject as encoded words, ten Content-Disposition lines in both their ASCII and RFC 5987 forms, and the boundaries come to about 33 KiB. Built whole, that worst shape measures **16.45 MiB** (17,252,261 bytes) — under the 17 MiB `outgoingRawMessageBytes` states, with 0.55 MiB above it on purpose, because a ceiling a message at the cap can reach is a refusal after the build. `outbound-worker-integration.test.ts` builds exactly that message, through the store and out to the bytes the provider is handed, and asserts both that it is over 15 MiB and that it is inside the ceiling, so the ceiling is a figure a test can fail rather than one nothing reaches. The outbox checks a message against that figure by name, with both sizes in the refusal, before it writes a row. `MAX_SERIALIZED_SUBMISSION_BYTES` in `outbound-store.ts` is 1 MiB and no longer follows it at all: the row's JSON holds the ids, the envelope and the two digests, and 200 addresses of 254 bytes is about 51 KiB of that, about 102 KiB escaped at its worst. The JSON body that carries the request is capped at 24 MiB, which is the 13.68 MiB of base64 plus a 1 MiB text body escaped at its worst six bytes per source byte. That stays under the 30m `client_max_body_size` measured on the droplet, so the edge does not move with the cap. Bytes are not the whole cost of a body: 24 MiB of JSON that is all structure parses into hundreds of megabytes, measured at a peak of 966 MiB for eight million empty objects under `attachments` and 561 MiB for twelve million numbers, against 112 to 139 MiB for the same bodies read and never parsed. So a body read past the 16 KiB small cap is held to the structure a send can have before it is decoded: `exceedsMailJsonStructure` in [`send-attachment-codec.ts`](../lib/mail/send-attachment-codec.ts) counts the brackets, braces and commas outside strings in one pass and stops at the 1,409th, eight times what a send at every cap holds (167). Brain's routes (`readBoundedMailJson`: send, the draft doors) and the service's own `readJsonBody` both ask it and answer their existing 400. The two hostile bodies now peak at 135 to 140 MiB and are refused in about 10 ms, and a send at every cap pays 6 to 8 ms for the count. A body the count lets through can cost more, because the pass runs on the event loop and is slowest on short strings and escapes: 24 MiB of nothing but empty strings took 878 ms and 24 MiB of escaped quotes 817 ms on a loaded machine, against 36 ms for one 24 MiB string, and both doors answer only the authenticated owner, whose own time that is. The note store's own 25 MiB per-file cap is a different limit on a different path and does not move with these.

The outbox row itself: `submission_json TEXT` for the record and `raw_rfc2822 BLOB` for the message, at `user_version` 3. The migration from 2 adds the column and fills it one transaction per row, so one message is in memory at a time and a file that loses power part way resumes from the rows still empty. It walks by key, five hundred at a time, with no bound on the account. It does not rebuild the table, because at version 2 `smtp_submission_state` holds a foreign key into `outbox` with ON DELETE CASCADE and the two drafts triggers fire on an outbox insert, so a drop-and-copy would delete every SMTP submission's state and bump draft revisions on the way through. The migration is one way: a service that knows schema 2 finds no message in the shortened JSON and refuses the file, so take `ops/brain-mail-state-rollback.py snapshot` before the release that migrates.

A row whose message cannot be read — base64url that does not decode, digests that do not match it, or a message above the outgoing ceiling — is marked failed with `runnable_at` NULL and an empty message, and the migration carries on. One message is the casualty rather than the account: throwing there left `user_version` at 2, so every later open repeated the failure and the account could not send, read a status or drain what was already queued, while under schema 2 the same corruption cost exactly the row that carried it. The operation id goes to the log as `mail_outbox_row_unreadable`. The same marking is what a version 1 row gets, and what a message above today's ceiling gets in both migrations, so a cap that comes down never fails an open.

That ceiling is also where a lowered cap now bites. A queued message above it is read back by the store — the store's own bound is the structural 40 MiB — and refused at the transport instead, by `admitOutgoingRawMessage` in the Gmail adapter, the SMTP wire and the send state. So lowering the cap narrows the window from the store to the transport rather than closing it: the message stays readable and visible, and it stops at the provider rather than at the row.

The queue listing carries identities, never messages. `listRunnable` returns the account and the operation for each runnable row and the worker reads each message at the moment it delivers it, because the worker takes twenty rows by default and delivers them one at a time — twenty messages at the cap is 274 MiB of message, which leaves the process less of `MemoryMax=296M` than a bare node takes. It was measured at the 8 MiB cap of the day: 219 MiB of message, 274 MiB resident, past the `MemoryMax` of 256M. One message is resident whatever the backlog, which the drain rows below measure. A compare-and-swap reads the JSON alone for the same reason: the message's identity is its two digests and both are in the JSON, so a transition never allocates the message to compare it.

The body prefetch was measured against the same bar. The probe puts the service's own coordinator, content cache, blob store, work runner and socket parser client in one process and the parser worker in another, as production does, and a fake provider streams 200 letters from disk after 150 ms each, as a Gmail account's would be (an IMAP account is paced, §10); the letters are written by a separate process first, so their making never lands on the mark. Three runs each, worst shown, Node 22 on darwin against a 35.8 MiB bare node:

| 200 letters, median 60 KiB of HTML and text, one in twenty | Peak | Fill time | Fetched / kept / left for the open | On disk |
| --- | ---: | ---: | ---: | ---: |
| a 1 MiB marketing letter | **134.6 MiB** | 46 s | 177 / 176 / 23 | 48.0 MiB |
| that letter with a 1.85 MiB attachment, raw just under the size gate | 150.9 MiB | 27 s | 96 / 94 / 104 | 47.9 MiB |
| that letter with a 6 MiB attachment, the gate lifted, earlier fill order | 186.4 MiB | 83 s | 200 / 47 / 0 | 40.3 MiB |
| that letter with a 15 MiB attachment, the gate lifted, earlier fill order | 219.7 MiB | 89 s | 200 / 27 / 0 | 42.2 MiB |

The peak follows the largest letter the prefetch parses, one at a time, not the number of letters. Newest first, the fill fetches what the budget keeps and stops once it is full: the one or two fetched and then evicted were already on their way when it filled, and the oldest letters wait for their open. The last two rows were taken before the fill order changed, on the same parse path, so their peaks hold and their other columns show the order this replaced; the last is past the 217 MiB bar, and letters that size crowded every other body out of the budget, which is why a thread the provider sizes past 4 MiB waits for its open (`privacyPrefetchMaxThreadBytes`, §10). An open still parses whatever is opened, as it always did.

One bound sits outside that file because it belongs to the browser rather than the service. `UNIFIED_FANOUT_LIMIT` in [`components/mail-surface.tsx`](../components/mail-surface.tsx) caps how many per-account requests the merged inbox has in flight at once, across its first load, its load-more, and its silent refresh (one account's page one on a `mail` event, every account's on the five-minute safety net and on a reset). The merge itself is generic in the number of accounts, so the account cap can rise without it noticing, and the merged inbox is the one surface that asks every account at the same moment. The peak it makes stays at three however many accounts are connected, and the accounts waiting a turn read as pending rather than as empty or as failed.

[`MailSystemAdmissionPort`](../lib/mail/ports.ts) atomically reserves aggregate capacity before each connection, fetch, parse, SMTP submission, queue, temp blob, or WAL-growing operation. Its exact delta validator rejects unknown, negative, fractional, non-finite, accessor-backed, or individually oversized counters before arithmetic. [`admitMailSystemUsage`](../lib/mail/security.ts) rejects a snapshot above any quota, including the explicit fetch/parser/SMTP concurrency fields. Per-account limits cannot substitute for these global limits.

Later service units must enforce the executable process contract below the host's physical capacity: 232 MiB soft memory pressure, 296 MiB hard memory, 35% CPU, 32 tasks, and 256 file descriptors. The parser worker has its own smaller 128/192 MiB, 20% CPU, 8-task, and 64-file-descriptor contract. A parser failure, out-of-memory kill, or process restart must leave only a resumable atomic sync page or an expired lease. It must not publish half a mailbox generation or retry an ambiguous send.

Disk admission is checked before a fetch, local compose attachment, or MIME queue write. When free space crosses the warning floor, pause cache growth and evict unpinned cache blobs. When it crosses the hard floor, reject new local writes with a durable error and keep existing mail readable. Exact floors depend on a measured production baseline and are deferred.

## 12. Threat model

| Threat | Required control | PR0 evidence |
| --- | --- | --- |
| SSRF through custom hostnames | Validate a complete short-lived DNS generation, block special ranges independently in Brain and relay, sign only the literal target, and never fall back to hostname dialing | Endpoint, target, expiry, tunnel-proof, and session-factory tests |
| Service dials an owner-configured public host (direct submission) | Complete-set DNS generation no older than five minutes, forbidden ranges refused in Brain, dial by literal with the observed peer checked against it, original-hostname SNI with `rejectUnauthorized`, AUTH only after verified TLS, one worker and one operation per pass, 10 s connect and 60 s session ceilings, `LimitNOFILE=256` | Direct factory, verifier, wire, and runtime composition tests |
| Relay becomes an open proxy (relay transport only; not applicable to direct submission) | Cloudflare Access plus fresh challenge HMAC, public literal target only, ports 465/587, one socket, fixed deadline, frame and byte caps | PR0 tunnel contract; implementation and deployed negative tests required |
| TLS downgrade or credential theft | Fixed TLS/port pairs, trusted account/protocol/endpoint/credential binding, pinned-IP plus original-SNI policy, auth only after verified TLS, mandatory STARTTLS | Cross-pair, proof, and event-order tests |
| Secrets in Brain or logs | Separate opaque protocol refs, isolated adapter-owned session factory, disabled provider logging, top-level log allowlist | Port types, session fakes, and projection tests |
| Cross-process socket caller | Root/systemd-owned socket, unique Brain client group, mode `0660`, bounded requests; optional replay-safe capability | Service requirement, implementation deferred |
| HTML XSS and trackers | Sanitize, block remote resources, sandbox, CSP | HTML policy and resource tests |
| Active inline attachments | Raster CID allowlist, all other types download | Attachment policy tests |
| MIME decompression, image, or nesting bomb | No-network parser worker, exact request/result IPC projection, and pre-allocation aggregate budgets | Progress, image, request/result-projection, budget, and isolation tests |
| Duplicate outgoing mail | Immutable MIME, idempotency key, lease, SMTP parser in Brain, and pre-DATA risk mark before the first relay frame | Submission state and relay-boundary tests |
| Partial recipient delivery | Exact accepted/rejected partition, no retry of original envelope | Submission state tests |
| Lost accepted mail in Sent | Separate durable Sent-copy retry state | Submission state tests |
| UID reuse after mailbox reset | UIDVALIDITY in identity, staged generation swap | Sync state tests |
| Worker crash | Per-attempt identity observation, page/cursor identity equality inside one atomic commit, durable literal barriers, bounded leases | Lease, state, mismatch, and atomic fake tests |
| Cache corruption or loss | Rebuildable cache separated from local state | Storage design, implementation deferred |
| Disk full during blob write | Temporary file, hash, fsync, atomic publish, admission floor | Implementation deferred |
| Malicious logs or filenames | Structured top-level event projection, discard unknown data, generated download name | Projection contract, download implementation deferred |
| Parser compromise steals credentials | Separate worker identity without network, credentials, or durable database | Isolation port/fake now, OS sandbox test with MIME implementation |
| Shared-host exhaustion | Atomic aggregate reservations including fetch/parser/SMTP concurrency plus process memory/CPU/task/FD ceilings | Delta, concurrent-reservation, snapshot, and future service-unit tests |
| Dependency compromise | Frozen lockfile, minimal packages, Linux artifact tests, source review | No PR0 dependency change |

Out of scope for the first complete slice: malware scanning, PGP, S/MIME, shared mailboxes, Exchange proprietary APIs, JMAP, server-side rules, and remote-image proxying. Attachment download remains untrusted even when its MIME type is familiar.

## 13. Logging and health

Allowed structured log fields:

- event name
- account ID
- mailbox ID
- operation ID
- state phase
- duration bucket
- account, mailbox, message, thread, attachment, recipient, queued-submission, remote-image, remote-image-attempt, IMAP IDLE failure, and Sent-scan skipped-envelope counts
- raw-MIME, cache, temporary, and WAL byte counts
- stable error code
- refusal reason, a stable code naming which site raised the error code
- SMTP transport kind, `direct` or `authenticated_byte_relay`, on the start record

Never log subjects, addresses, Message-IDs, filenames, headers, body fragments, raw MIME, credentials, IMAP command payloads, SMTP payloads, or server response text that can echo message data. [`projectMailLogRecord`](../lib/mail/security.ts) constructs the final record from the complete top-level allowlist and discards every unknown or nested value. Raw adapter errors and configuration objects never reach it. Invalid event names reject the whole record.

**Every answered failure is written down, not only the ones that crashed.** The threshold was a status of 500 for a while, which made an outage loud and left every refusal silent — a 409 saying an account's server has no folder for an archive, a 404 for a thread the reader can still see, a 429 from a provider. Each of those is a decision the service made about the owner's mail, and a morning of them could pass without a line. `mail_request_failed` carries the stable code for any status of 400 or more, alongside the account the request named and a `phase`.

A `phase` is a route family and its verb — `thread_patch`, `message_content_post`, `mailbox_thread_get` — derived from the path by [`mailRequestPhase`](../lib/mail/security.ts) rather than passed in, so it cannot drift from the routes. The path itself never travels: thread, message and attachment ids live there and none of them has a field on the allowlist. A route the table does not know logs `unknown_route`.

The account id in a `mail_request_failed` record is the one the request named, and it is written only when it has the shape of one: `account-a` and thirty-two hex digits. The projection's own guard admits any 128-character identifier, which is wide enough for a token pasted into the query, so the router checks the shape before the record does and a request that names something else is recorded without an account.

The service writes on two streams, and under one name each. `writeMailLogRecord` in [`security.ts`](../lib/mail/security.ts) puts an answered failure on stderr; `writeServiceLog` in [`main.ts`](../lib/mail/service/main.ts) puts the service's own lifecycle and worker events — `mail_service_started` (carrying `"phase": "running"` or `"phase": "paused"`, which is what that start did rather than what the stored flag says, and `"transport": "direct"` or `"authenticated_byte_relay"` when the flags composed an SMTP runtime, with no field for a relay URL or a provider host), `mail_service_stopping`, a worker's stop failure, the remote-image pipeline's `mail_remote_image_drain_started`, `mail_remote_image_settled` and `mail_remote_image_drain_finished`, the new-senders screen's `mail_sender_blocked_archived` and `mail_sender_restore_failed` (a `threadCount` per account each), `mail_sender_screen_failed` and `mail_service_senders_unavailable`, its Sent-folder scan's `mail_sender_sent_scan` (the envelopes a batch read as `messageCount`, the addresses that became known as `recipientCount` and the envelopes passed over as `skippedCount`; a `reason` of `no_sent_mailbox`, `examine_refused`, `mailbox_list_unsupported`, `batch_failed`, `uidvalidity_changed`, `uidnext_regressed`, `envelope_line_too_long`, `envelope_unreadable`, or `scan_failed` with a stable `errorCode`; and never an address, a UID or a folder name), IMAP IDLE's `mail_imap_idle_connected` and `mail_imap_idle_fallback` (a `reason`, a stable `errorCode` for a session that never opened, and the `failureCount` in a row), and the scheduler's `mail_background_sync_failed` (the failed sync's stable `errorCode`, `unclassified_error` for an error that has none, and for an IMAP account a `reason` naming the cause: the server's bracketed response code as `server_unavailable`, ImapFlow's own code as `line_too_large`, the session's code as `imap_connection_timeout`, or `type_error`; one line per attempt, which the backoff spaces out, and never the server's text) — on stdout. A settled image carries its outcome as the `phase` (`fetched`, `blocked`, `origin_refused`, `budget_exhausted`, `transient`), the fetcher's stable code as `errorCode`, and the bytes a fetched image added to the cache as `cacheBytes`; a transient retry is always one interval away, so the record does not repeat it. A drain starts with the images it means to take as `remoteImageCount` and finishes with the ones it attempted as `remoteImageAttemptCount`, which differ when teardown cut it short or another path settled an image first. No field names an image, a URL or a host. Both go through the same projection. The artifact smoke reads the two apart, which is why the router never imports the stderr writer under the stdout writer's name.

Brain's own proxy layer writes two events, because a failure it manufactures is one the service never saw and cannot record. `mail_proxy_request_failed` covers the three cases where the service's answer was never heard — `mail_service_timeout`, `mail_service_unavailable`, and `mail_service_invalid_response` — and `mail_api_action_failed` covers a route handler throwing something that is not a service answer at all. A cancelled request is not logged: the browser dropping a read it no longer needs happens on every thread switch. A code the service coined is not logged twice.

`mail_service_invalid_response` is the one to read closely. It means Brain refused to relay what its own service said, which is right for a transport code and a bug for a domain code — the status and the meaning are both lost, and a refusal a surface knows how to explain arrives looking like an outage. The forwarding set lives in [`brain-mail-client.ts`](../lib/mail/brain-mail-client.ts), and a new service error code on a message or account route belongs there in the same commit that adds it.

The service's error vocabulary is declared once, as `MAIL_SERVICE_ERROR_CODES` in [`http.ts`](../lib/mail/service/http.ts), in three groups: `relayed` codes exist to tell a surface something it can act on and Brain forwards each unchanged; `transport` codes mean the request never formed and Brain collapses them on purpose; `admission` codes belong to the ledger's own routes, which no surface calls. `MailHttpError` accepts only a code from that set, so every code that can reach the wire — a literal in the router or `error.code` relayed off a typed error class — is a declared one, and `proxies every relayed service error code` asserts the forwarding set holds every `relayed` code and none of the others. The test used to grep the router for literals, which could not see the sites that relay an error class's own code, and five `smtp_*` account codes shipped that way with no place in the forwarding set: a wrong outgoing password reached the settings surface as a 502 outage. `sync_paused` is a `relayed` code: a 409 on a sync trigger or on either send door while the owner has Mail switched off, and a refusal a surface can explain rather than an outage it has to guess at.

The typed health contract reports API version, exact build commit/time, status, nullable local/cache schema versions for the pre-database shell, separate receive and send readiness, active-account count, queue depth, nullable last-successful-sync age, `normal`/`warning`/`critical` cache pressure, and a nullable bounded stable error code. Status is `ok`, `degraded` or `paused`. **`paused` outranks the other two and is not a verdict about either readiness**: it is the state the owner asked for through `PATCH /v1/sync`, so the readinesses go on saying what they would have said and only the headline moves, and the validator's readiness-consistency rule is skipped for `paused` alone. Nothing in Brain's interface reads the field today; it is an operational signal, and the one place the difference between a switched-off mail client and a broken one is legible without the settings file. Account health aggregates the Inbox and every hidden system mailbox: an explicit Sent, Starred, Spam, Trash, or All Mail failure cannot be masked by a healthy Inbox, and the age uses the oldest completed mailbox refresh while preserving the existing Inbox age before first hidden hydration. `sendReadiness: egress_blocked` necessarily makes overall status degraded. Its exact validator rejects unknown, accessor-backed, inconsistent, or out-of-quota values. It does not query a provider during a health request. One field is optional: `sendTransport`, `direct` or `authenticated_byte_relay`, which a service that composed an SMTP runtime adds and a receive-only one leaves out. It is the one thing in the answer Brain itself reads, through `readSendTransport` in [`brain-mail-client.ts`](../lib/mail/brain-mail-client.ts), and the reader holds nothing else in the answer to a shape, so a later field does not break it: the agent's send tools give a custom-domain account's files the whole 10 MiB cap when the session is direct and the relay's 1 MiB otherwise, including when the service does not say. Every such account had the relay's budget before the field existed, on hosts whose SMTP no longer went through the relay.

Both readinesses answer from that aggregate and nothing else, because a health request may not dial a provider. `not_configured` means no account is wired for that path. Beyond that, receive is `ready` once the schemas exist and every account holds a completed sync with no recorded error, and `degraded` otherwise — never having synced is not the same as being healthy. Send does not wait on a sync: a queue can take a letter on an account whose first refresh is still running, so only a recorded error, reauth included, takes send readiness away. A readiness cannot claim `ready` before its schemas are built, and the validator refuses the pair. **`degraded` has to be able to be wrong.** For a while the code had no branch that could produce `ready` at all, so a service syncing cleanly reported degraded on both paths with a null error code, and the endpoint could not tell an incident from an ordinary healthy run.

## 14. Deterministic test surface

[`lib/mail/testing/fakes.ts`](../lib/mail/testing/fakes.ts) provides network-free adapters:

- scripted IMAP pages and disconnect points
- scripted SMTP acceptance, partial recipient rejection, and transport ambiguity
- scripted Sent APPEND with mandatory literal barrier and UID-less success
- IMAP/SMTP session factories with observable `binding_resolved`, `credential_loaded`, relay authorization/connect, `dial_started`, TLS/STARTTLS verification, `auth_sent`, and `session_ready` ordering; relay absence of `remoteAddress` remains explicit
- one atomic fake transaction that rejects any sync page/generation/cursor mismatch
- an isolated parser fake that exact-projects and bounds both IPC request and response and has no endpoint or credential surface
- an atomic aggregate-admission fake that proves one of two simultaneous reservations loses at a concurrency ceiling
- an idempotent fake outbox that rejects key reuse with different MIME
- recorded protocol calls bound to a session identity, containing neither credential references nor secret values

Required cases before a real provider adapter can merge:

| Area | Cases |
| --- | --- |
| Sync | initial, resume, fresh identity observation per attempt, disconnect each page, atomic rows+cursor crash points, UIDVALIDITY change, vanished UIDs, stale lease, no QRESYNC, no IDLE |
| Send | one connection per SMTP session, bounded multiline replies, STARTTLS and post-TLS EHLO, auth-after-TLS, partial recipients, dot-stuffing, exact post-`354`/pre-first-DATA-byte barrier, 4xx before DATA, 5xx, disconnect before DATA, disconnect after DATA, late lease response, worker crash, Sent APPEND pre-literal retry, post-literal unknown, tagged OK without UIDPLUS, permanent APPEND rejection |
| MIME | limit minus one, exact limit, limit plus one, deep nesting, many parts, malformed headers, truncated body |
| HTML | scripts, forms, SVG, CSS URL, protocol-relative tracker, CID mismatch, event handlers, base tag |
| Endpoint | IP literals, empty/mixed/duplicate/oversized DNS answers, NAT64, DNS expiry, credential/host cross-pair, invalid cert, hostname mismatch, STARTTLS missing, relay target mismatch or nullable peer, zero secret reads before binding/target admission, and zero auth sends before verified TLS |
| Relay | missing Access/HMAC, stale or replayed challenge, target/port substitution, private address, frame gap/duplicate/oversize, backpressure, absolute deadline, one socket, no reconnect, and close in every pre/post-DATA state |
| Storage | crash before blob publish, crash before transaction commit, WAL recovery, cache rebuild, backup restore |
| Capacity | mailbox, connection, IDLE, fetch, parser, SMTP, queue, cache, temp, WAL, FD, DOM, cumulative image, concurrent reservation, and process ceilings |

Tests use synthetic domains and content: reserved names such as `example.test`, `example.com` and `.example`, except where a case turns on a provider domain the product's own code recognizes (`gmail.com` and `googlemail.com` for Gmail address canonicalization, `icloud.com` for the IMAP host preset). They never contain the owner's real addresses, messages, passwords, tokens, or production hostnames.

## 15. Pull request sequence

Each pull request stays independently releasable. A release with an unused module must not change production behavior.

1. **PR0, contracts**: this document, ports, state machines, limits, deterministic fakes, unit tests.
2. **PR1, Cloudflare egress feasibility**: disabled-by-default Worker byte relay, challenge HMAC, WebSocket Duplex client, independent frame acknowledgements, adversarial local tests, dry-run bundle, and an operator staging probe. Production routing remains off.
3. **PR2, service shell**: dedicated process, root/systemd-owned Unix socket with unique Brain client group and mode `0660`, bounded HTTP-over-UDS, versioned health and aggregate admission only, no provider credentials or native addon. Unit assertions enforce the PR0 service and parser process contracts.
4. **PR3, persistence**: two SQLite databases, migrations, blob stores, atomic sync-page commit with page/cursor identity enforcement, backup and cache rebuild tests, and exact Linux native-artifact proof.
5. **PR4, account provisioning**: separate IMAP/SMTP auth refs, trusted transport bindings, encrypted credential storage, short-lived complete-set DNS preflight, ImapFlow sync/fetch factory, SMTP protocol-session foundation over direct or authenticated relay, cross-pair rejection, secret rotation, and zero auth sends before TLS proof. No message sync or SMTP DATA.
6. **PR5, IMAP metadata sync**: folders, bounded metadata pages, cursors, UIDVALIDITY rebuild, QRESYNC fallback, IDLE scheduler. No raw MIME download. The later IMAP message-bodies slice added the bounded `BODY.PEEK[]` raw fetch through the shared content pipeline.
7. **PR6, MIME receive path**: separate bounded raw fetch, isolated no-network parser worker, incremental budgets, sanitized text/HTML, verified raster metadata, and safe downloads.
8. **PR7, SMTP and Sent copy**: bounded first-party SMTP state machine over one byte transport, first-party IMAP APPEND barrier adapter, durable outbox, idempotent queue replay, per-recipient outcomes, exact awaited post-`354`/pre-DATA and APPEND barriers, ambiguity states, UID-less reconciliation, terminal failures, and a manual test mailbox.
9. **PR8, Brain integration and UI**: Mail entry, list and reader, composer, responsive states. A design reviewer takes this gate against the Brain design system before implementation.
10. **PR9, canary and operations**: Cloudflare Access, real-provider 465/587 and 1 MiB CPU proof, resource measurement, backup restore, provider matrix, rollback, then one test account.

No step receives production credentials until its security tests and the full Brain gate are green. No UI step begins before the underlying failure states are representable through the service API.

## 16. Remaining product decisions

These do not block PR0:

- which accounts enter the first canary
- cache retention and offline body pinning
- manual actions for `delivery_unknown`, `sent_copy_unknown`, `sent_copy_failed`, and rejected recipients in a partial delivery
- deletion, archive, snooze, and undo timing
- conversation grouping rules
- later body-search scope beyond the shipped local header/preview index
- whether drafts synchronize through IMAP in the first release
- exact disk warning and hard floors after measurement

They must be resolved before the pull request that makes each behavior user-visible.

## 17. PR0 acceptance gate

PR0 is complete only when:

1. No runtime dependency changes.
2. No credential, provider connection, socket, database, systemd, UI, deploy, or production mutation exists.
3. State transitions are pure and reject stale attempts.
4. Every resumed sync attempt observes UIDVALIDITY again, and rows plus cursor advance have one atomic storage port.
5. The selected first-party SMTP protocol contract owns one provider connection over one direct or authenticated byte transport, and SMTP DATA plus first-party IMAP APPEND success are impossible without their exact awaited durable barriers.
6. SMTP ambiguity and partial recipient delivery cannot return the original envelope to automatic retry.
7. APPEND ambiguity, UID-less success, and permanent rejection have distinct non-SMTP-retry states.
8. A UIDVALIDITY rebuild cannot replace the active generation before completion.
9. Short-lived complete-set DNS validation, trusted account/protocol/endpoint/credential binding, adapter-owned session factories, configured literal-IP/original-SNI TLS proof, exact relay request/proof validation, nullable observed-peer honesty, and auth-after-TLS ordering are mandatory contracts with deterministic cross-pair and failure tests.
10. IMAP and SMTP use separate usernames and opaque credential references.
11. Metadata sync and raw MIME fetch are separate contracts.
12. The parser port proves no network and no credential access; exact bounded IPC validators strip every unknown request/result field and reject malformed or oversized result descriptors.
13. Incoming/outgoing message, relay frame/session, cumulative decoded-image, incremental parser, atomic aggregate service including fetch/parser/SMTP concurrency, and separate service/parser process limits are executable, not prose only.
14. Logs are projected onto the documented allowlist and never serialize adapter errors.
15. Queue replay exposes an idempotency key and server-computed caller-request fingerprint that excludes server-generated timestamps.
16. Fakes execute every state and security ordering, page/cursor mismatch, cross-paired binding, and concurrent capacity race without a network.
17. `pnpm check` is green.

The full implementation must also clear the gate `AGENTS.md` describes and
the release checks in `docs/release-checklist.md`.
