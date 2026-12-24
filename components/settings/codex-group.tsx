"use client";

// Codex on Home: the owner's own ChatGPT plan writing the headline, the
// suggestions and the odd new widget. What leaves for OpenAI is said here
// BEFORE the button that lets it, and the two switches work in every state,
// so a person can close Mail and only then connect.

import { useCallback, useEffect, useState } from "react";
import { formatAgo } from "@/lib/format-ago";
import { Button } from "../ui/button";
import { CopyRow, Segmented, SettingsGroup, SettingsRow } from "./shared";

/** `app/api/settings/codex/route.ts` answers this. Declared here, like the
 *  shapes in `connections-section.tsx`: that side opens files. */
type CodexView = {
  available: boolean;
  supported: boolean;
  state: "disconnected" | "installing" | "waiting" | "connected";
  progress: { done: number; total: number | null } | null;
  login: { url: string; code: string } | null;
  problem: string | null;
  enabled: boolean;
  mail: boolean;
  notes: boolean;
  mailModule: boolean;
  running: boolean;
  updated: number | null;
  runProblem: string | null;
  next: number | null;
};

const GUIDE = "https://github.com/michaelbrowk/brain/blob/main/docs/codex.md";
const FAILED = "That did not work. Try again.";

const CONNECT_PROBLEM: Record<string, string> = {
  device_code_off:
    "ChatGPT refused to sign in with a code. Turn on device code login in ChatGPT's security settings, then connect again",
  code_expired: "The code ran out before it was entered. Connect again for a new one",
  download_failed: "Codex could not be downloaded. Check this server's connection, then connect again",
  bad_digest: "The download was not the Codex this version of Brain expects, so it was thrown away",
};
const RUN_PROBLEM: Record<string, string> = {
  signed_out: "ChatGPT signed this server out. Disconnect, then connect again",
  usage_limit: "Your ChatGPT plan has no Codex use left for now. Brain asks again at the next time",
  unavailable: "The Codex service did not answer",
};

const clock = (at: number) =>
  new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

function progressText({ progress }: CodexView): string {
  if (!progress) return "Getting ready";
  const mb = (bytes: number) => Math.round(bytes / 1_000_000);
  return progress.total
    ? `Downloading Codex, ${mb(progress.done)} of ${mb(progress.total)} MB`
    : `Downloading Codex, ${mb(progress.done)} MB`;
}

export function CodexGroup({
  onToast,
  onCopy,
}: {
  onToast: (title: string) => void;
  onCopy: (value: string, said: string) => void;
}) {
  const [view, setView] = useState<CodexView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/settings/codex");
      if (!response.ok) throw new Error(String(response.status));
      setView((await response.json()) as CodexView);
      setFailed(false);
    } catch {
      setFailed(true);
      // The same answer as a new object: a look that failed while the page
      // was following a sign-in is followed by another look.
      setView((held) => held && { ...held });
    }
  }, []);

  const connected = view !== null && view.enabled && view.state === "connected";
  const connecting = view !== null && (view.state === "installing" || view.state === "waiting");
  // The first run starts by itself once the code is entered.
  const updating = connected && (view.running || (view.updated === null && view.runProblem === null));
  // The sign-in happens on OpenAI's page, so this one has to look for itself.
  // `view` is in the list because each answer sets the next look.
  useEffect(() => {
    if (view !== null && !connecting && !updating) return;
    const timer = window.setTimeout(() => void load(), view === null ? 0 : 1_500);
    return () => window.clearTimeout(timer);
  }, [view, connecting, updating, load]);

  const send = async (method: "POST" | "PUT", body: object, said?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/settings/codex", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(String(response.status));
      setView((await response.json()) as CodexView);
      if (said) onToast(said);
    } catch {
      onToast(FAILED);
      void load();
    } finally {
      setBusy(false);
    }
  };

  const connect = () =>
    void send("POST", {
      action: "connect",
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });

  const allow = (key: "mail" | "notes", label: string, hint: string, off = false) => (
    <SettingsRow label={label} hint={hint}>
      <Segmented
        label={`Let Codex read ${label.toLowerCase()}`}
        value={view?.[key] && !off ? "on" : "off"}
        disabled={busy || off}
        options={[
          { value: "off", label: "Off" },
          { value: "on", label: "On" },
        ]}
        onChange={(next) => void send("PUT", { [key]: next === "on" })}
      />
    </SettingsRow>
  );

  const guide = (
    <a className="btn btn-quiet" href={GUIDE} target="_blank" rel="noreferrer">
      How to add it
    </a>
  );

  return (
    <SettingsGroup
      title="Codex"
      description="Writes Home's headline, suggestions and new widgets three times a day, on your ChatGPT plan"
    >
      {view === null ? (
        <SettingsRow label={failed ? "Couldn't load Codex settings" : "…"}>
          {failed && (
            <Button variant="quiet" onClick={() => void load()}>
              Try again
            </Button>
          )}
        </SettingsRow>
      ) : !view.available ? (
        <SettingsRow
          label={view.enabled ? "The Codex service does not answer" : "Codex is not part of this installation yet"}
          hint={
            view.enabled
              ? "Home goes on without it"
              : "It runs as a small service beside Brain"
          }
        >
          {guide}
        </SettingsRow>
      ) : !view.supported ? (
        <SettingsRow
          label="Codex does not run on this machine"
          hint="It needs Linux on an x64 or arm64 processor"
        />
      ) : view.state === "installing" ? (
        <SettingsRow label={progressText(view)} hint="Once only. You can leave this page">
          <Button variant="quiet" disabled={busy} onClick={() => void send("POST", { action: "cancel" })}>
            Cancel
          </Button>
        </SettingsRow>
      ) : view.state === "waiting" && view.login ? (
        <SettingsRow
          label="Enter this code on OpenAI's page"
          hint="It works for 15 minutes. This page notices when you are done"
          stack
        >
          <CopyRow
            label="Copy code"
            mono
            value={view.login.code}
            onCopy={() => onCopy(view.login?.code ?? "", "Code copied")}
          />
          <div className="flex items-center justify-end gap-2">
            <Button variant="quiet" disabled={busy} onClick={() => void send("POST", { action: "cancel" })}>
              Cancel
            </Button>
            <a className="btn btn-ink" href={view.login.url} target="_blank" rel="noreferrer">
              Open OpenAI
            </a>
          </div>
        </SettingsRow>
      ) : connected ? (
        <>
          <SettingsRow
            label={updating ? "Updating Home" : "Connected"}
            hint={
              updating
                ? "This takes a minute or two"
                : [
                    view.updated !== null && `Updated ${formatAgo(new Date(view.updated).toISOString())}`,
                    view.next !== null && `next at ${clock(view.next)}`,
                  ]
                    .filter(Boolean)
                    .join(", ")
            }
          >
            <Button
              variant="quiet"
              disabled={busy || updating}
              onClick={() => void send("POST", { action: "refresh" })}
            >
              Refresh now
            </Button>
          </SettingsRow>
          {view.runProblem && !updating && (
            <SettingsRow
              label="The last run did not finish"
              hint={RUN_PROBLEM[view.runProblem] ?? "Brain tries again by itself"}
            />
          )}
        </>
      ) : (
        <SettingsRow
          label={view.problem ? "Not connected" : "Connect your ChatGPT account"}
          hint={
            view.problem
              ? (CONNECT_PROBLEM[view.problem] ?? "ChatGPT did not finish the sign-in. Connect again")
              : "Brain downloads Codex once and gives you a code to enter on OpenAI's page"
          }
        >
          <Button variant="ink" disabled={busy} onClick={connect}>
            Connect
          </Button>
        </SettingsRow>
      )}
      {view?.available && view.supported && (
        <>
          <SettingsRow
            label="Sent to OpenAI on every run"
            hint="Titles, categories and dates of your tasks, and what the two switches below allow. Codex cannot open Brain, send mail or change anything itself"
          />
          {allow(
            "mail",
            "Mail",
            view.mailModule
              ? "Sender, subject and first lines of letters from people, seven days back"
              : "Mail is switched off in Modules",
            !view.mailModule,
          )}
          {allow("notes", "Notes", "The beginning of up to eight notes changed in the last two days")}
        </>
      )}
      {view !== null && (view.enabled || view.state === "connected") && !connecting && (
        <SettingsRow
          label="Disconnect"
          hint="Signs out of ChatGPT, deletes Codex and takes its widgets off Home"
        >
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void send("POST", { action: "disconnect" }, "Codex disconnected")}
          >
            Disconnect
          </Button>
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
