export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { waitForStandaloneStartupBarrier } = await import(
    "./lib/store/standalone-startup-barrier"
  );
  await waitForStandaloneStartupBarrier();
  const { installSseShutdownSignalHandlers } = await import(
    "./lib/store/sse-shutdown"
  );
  installSseShutdownSignalHandlers();

  // The store is created by the first request, so a notes root this process
  // cannot write would leave `docker compose logs web` showing a clean boot
  // and surface only when someone saves. Probe it once here and put the cure
  // in the boot log. The store still refuses every request, and deep health
  // reports notes_store_init, until the folder is fixed.
  const [{ NOTES_ROOT }, { ensureWritableNotesRoot }] = await Promise.all([
    import("./lib/store"),
    import("./lib/store/notes-root"),
  ]);
  await ensureWritableNotesRoot(NOTES_ROOT).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[brain/store] ${message}`);
  });

  // The daily release check. Off under NODE_ENV=test and BRAIN_UPDATE_CHECK=off;
  // otherwise one request thirty seconds after boot, then once a day.
  const { scheduleUpdateChecks } = await import("./lib/update-check");
  scheduleUpdateChecks();

  // The reminder scan. Off under NODE_ENV=test and BRAIN_REMINDERS=0;
  // otherwise one pass fifteen seconds after boot, then every thirty seconds.
  // It also carries the new-mail poll, on every second tick.
  const { scheduleReminderScans } = await import("./lib/reminders/scheduler");
  scheduleReminderScans();

  // Codex on Home. Off under NODE_ENV=test; otherwise a look once a minute at
  // whether one of its three daily times has passed, which reads one small
  // file and stops there until the owner has connected Codex in Settings.
  const { scheduleCodex } = await import("./lib/codex/run");
  scheduleCodex();

  // The mail change feed: one long poll against the mail service whose
  // answers reach open tabs as `mail` events. Off under NODE_ENV=test; it
  // sleeps while Mail is switched off and stops with the SSE streams. Not
  // under BRAIN_REMINDERS: that switch is for the notification scans, and a
  // list that updates itself is the Mail surface's own business.
  const { startMailChangeFeed } = await import("./lib/mail/change-feed");
  startMailChangeFeed();

  // The mail service is another process with its own restarts, so it is told
  // the module switch once here as a repair. Off under NODE_ENV=test like its
  // two neighbours above, and deliberately NOT awaited: boot must not wait on
  // a socket, the client carries its own timeout, and a service that did not
  // answer is repaired by the next start or the next flip.
  if (process.env.NODE_ENV !== "test") {
    const { tellMailServiceAboutModules } = await import("./lib/mail/module-sync");
    const silent = () => {
      console.warn(
        "[brain/mail] the mail service did not answer the module switch; it will be told again on the next start",
      );
    };
    // The rejection arm is not decoration. `tellMailServiceAboutModules`
    // answers `false` rather than throwing, and this is what keeps a future
    // regression in that promise a warn line instead of a boot crash: nothing
    // in this process installs an `unhandledRejection` handler, so Node's
    // default would stop Brain starting over one wrong environment variable.
    void tellMailServiceAboutModules().then((told) => {
      if (!told) silent();
    }, silent);
  }
}
