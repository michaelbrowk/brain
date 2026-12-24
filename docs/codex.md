# Codex on Home

Brain can ask OpenAI's Codex, on the owner's own ChatGPT plan, to write a few
things on Home: the line at the top, a tile of suggestions, and new widgets
when something in the notes deserves one. It is off until the owner connects
it, and Home works the same without it.

## Connect

Open Settings, Connections, Codex, and press Connect.

1. Brain downloads Codex, once. The version and its checksum are fixed in
   `codex-service/pinned.mjs`, and a download that does not match is thrown
   away. It is a 160 MB download that takes about 300 MB of disk, and 450 MB for
   the moment it is unpacked.
2. A code appears, with a link to OpenAI's page. Enter it there within 15
   minutes. The settings page notices by itself.
3. Home is written at once, and after that at 08:00, 13:00 and 18:00 on the
   owner's clock. If nothing it is told has changed since the last run, that
   run is skipped.

If ChatGPT refuses the code, turn on device code login in ChatGPT's security
settings and connect again. In a company workspace an administrator may have to
allow it.

Codex runs on Linux, on an x64 or arm64 processor.

## What is sent to OpenAI

Nothing before Connect. After it, on every run:

- **Tasks.** Title, category, dates and age of up to 200 open tasks, and the
  title, category and day of those closed in the last seven days.
- **Mail**, unless switched off. Sender, subject and first lines of up to 25
  letters from people, from the last seven days.
- **Notes**, unless switched off. The title and the first 1,800 characters of
  up to eight notes changed in the last two days. App pages are left out.
- **Home itself.** The widgets Codex wrote before, and the names of those the
  owner has hidden.

Page, task and letter ids are not sent. A module that is switched off in
Settings is not read. `lib/codex/collect.ts` is where all of it is put
together.

## What Codex can do

It answers with text and nothing else. It has no commands, no web search and no
way into Brain: Brain hands it the facts above and gets back one JSON object.
That object is treated as a stranger's. Brain drops what does not fit the shape
of a widget or names something it was not told about, and only ever writes
widgets whose id starts with `codex-` and the headline.

Notes and letters can hold text written to steer an AI. The worst such text can
do here is put a silly sentence on Home. It cannot send mail, change a note or
close a task.

## Disconnect

Disconnect signs out, deletes Codex and its sign-in from the server, and takes
its widgets and its headline off Home. What OpenAI has already received is
OpenAI's to keep or delete, under the settings of that ChatGPT account.

## Where it runs

In a service of its own beside Brain, reached over a Unix socket. The ChatGPT
sign-in lives there, readable by that service alone. It is never shown in
Settings, written to a log, or part of a notes backup, and the service cannot
see the notes, the mail or Brain's passwords.

### Docker

It is the `codex` service in `ops/docker/docker-compose.yml`, from the same
image. `install.sh` brings it along on an upgrade. An installation made by hand
needs the new compose file, not only a new tag:

```bash
curl -O https://raw.githubusercontent.com/michaelbrowk/brain/main/ops/docker/docker-compose.yml
docker compose up -d
```

The sign-in and the program are in the `codex-state` volume.

### systemd

Once Brain 0.25 or later is live, run this one time:

```bash
sudo bash /opt/brain/current/ops/bin/install-brain-codex.sh
```

`bash` is part of the command: an update takes the execute permission off every
file of a release. The script installs `brain-codex.socket` and
`brain-codex.service` and checks that they answer. The service starts when Brain
calls it and stops after five quiet minutes, so it takes no memory between runs,
and it picks up a new release by itself. Its files are in `/var/lib/brain-codex`.

To remove it, press Disconnect in Settings, then:

```bash
sudo systemctl disable --now brain-codex.socket brain-codex.service
sudo rm /etc/systemd/system/brain-codex.socket /etc/systemd/system/brain-codex.service
sudo systemctl daemon-reload
```

## When it does not work

| Settings says | What to do |
| --- | --- |
| Codex is not part of this installation yet | Install the service, as above |
| The Codex service does not answer | `docker compose logs codex`, or `journalctl -u brain-codex.service` |
| ChatGPT signed this server out | Disconnect, then connect again |
| No Codex use left for now | Nothing. Brain asks again at the next time |

A run that fails for another reason is tried again after half an hour, three
times at most, and then at the next time of day.
