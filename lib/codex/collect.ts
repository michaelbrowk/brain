import type { BrainMailClient } from "@/lib/mail/brain-mail-client";
import type { ModuleSwitches } from "@/lib/modules";
import type { TreeNode } from "@/lib/store/types";
import type { TaskView } from "@/lib/tasks/model";
import { dayIn } from "./schedule";

/** WHAT CODEX IS TOLD. Everything that leaves this machine for OpenAI is put
 *  together in this file, and `docs/codex.md` and the settings pane say the
 *  same in words: change one and change them all.
 *
 *  Each thing goes out under a short made-up name (`t1`, `m2`, `n3`). The real
 *  ids stay here and are what an answer is matched against, so an id cannot
 *  be invented and nobody outside learns one. */

const DAY_MS = 86_400_000;
const MAX_TASKS = 200;
const MAX_LETTERS = 25;
const MAX_NOTES = 8;
const NOTE_EXCERPT = 1_800;

export interface TaskFact {
  ref: string;
  id: string;
  page?: string;
  title: string;
  category?: string;
  when?: string;
  deadline?: string;
  overdueDays?: number;
  ageDays: number;
  idleDays: number;
}
export interface MailFact {
  ref: string;
  account: string;
  thread: string;
  from: string;
  subject: string;
  day: string;
  unread: boolean;
  start: string;
}
export interface NoteFact {
  ref: string;
  page: string;
  title: string;
  start: string;
}
export interface CodexFacts {
  today: string;
  tasks: TaskFact[];
  closed: { title: string; category?: string; day: string }[];
  mail: MailFact[];
  notes: NoteFact[];
}

type Letter = Pick<
  Awaited<ReturnType<BrainMailClient["listMailboxThreads"]>>["items"][number],
  "threadId" | "subject" | "participants" | "lastMessageAt" | "unread" | "snippet"
>;

export interface CollectPort {
  tasks(): readonly TaskView[];
  tree(): readonly TreeNode[];
  markdown(id: string): Promise<string>;
  accounts(): Promise<readonly { readonly accountId: string }[]>;
  letters(accountId: string): Promise<readonly Letter[]>;
}

const cut = (text: string, max: number) =>
  [...text.replace(/\s+/g, " ").trim()].slice(0, max).join("");
const flat = (nodes: readonly TreeNode[]): TreeNode[] =>
  nodes.flatMap((node) => [node, ...flat(node.children ?? [])]);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export function taskFacts(
  tasks: readonly TaskView[],
  now: number,
  zone: string,
): Pick<CodexFacts, "tasks" | "closed"> {
  const today = dayIn(zone, now);
  const day = (iso: string) => dayIn(zone, Date.parse(iso));
  const weekAgo = dayIn(zone, now - 6 * DAY_MS);
  return {
    tasks: tasks
      .filter((task) => !task.done)
      .slice(0, MAX_TASKS)
      .map((task, index) => {
        const dated = task.when !== undefined && task.when !== "someday" ? task.when : undefined;
        return {
          ref: `t${index + 1}`,
          id: task.id,
          page: task.page,
          title: cut(task.title, 200),
          category: task.category,
          when: task.when,
          deadline: task.deadline,
          overdueDays: dated !== undefined && dated < today ? daysBetween(dated, today) : undefined,
          ageDays: daysBetween(day(task.created), today),
          idleDays: daysBetween(day(task.updated), today),
        };
      }),
    closed: tasks.flatMap((task) => {
      if (!task.done || !task.doneAt) return [];
      const closed = day(task.doneAt);
      return closed >= weekAgo && closed <= today
        ? [{ title: cut(task.title, 200), category: task.category, day: closed }]
        : [];
    }),
  };
}

export async function collectFacts(
  port: CollectPort,
  allowed: { readonly mail: boolean; readonly notes: boolean; readonly modules: ModuleSwitches },
  now: number,
  zone: string,
): Promise<CodexFacts> {
  const { tasks, closed } = allowed.modules.tasks
    ? taskFacts(port.tasks(), now, zone)
    : { tasks: [], closed: [] };

  const letters: (Letter & { account: string; at: number })[] = [];
  if (allowed.mail && allowed.modules.mail) {
    // A mail service that is down costs the letters and not the run.
    try {
      for (const { accountId } of await port.accounts()) {
        for (const letter of await port.letters(accountId)) {
          const at = letter.lastMessageAt ?? 0;
          if (now - at < 7 * DAY_MS) letters.push({ ...letter, account: accountId, at });
        }
      }
    } catch {
      console.warn("[brain/codex] the mail service did not answer, so this run goes without letters");
    }
  }

  const notes: NoteFact[] = [];
  if (allowed.notes) {
    const recent = flat(port.tree())
      .filter((page) => page.kind !== "app" && now - Date.parse(page.updated) < 2 * DAY_MS)
      .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
      .slice(0, MAX_NOTES);
    for (const page of recent) {
      const markdown = await port.markdown(page.id).catch(() => null);
      if (markdown === null) continue;
      notes.push({
        ref: `n${notes.length + 1}`,
        page: page.id,
        title: cut(page.title, 200),
        start: [...markdown].slice(0, NOTE_EXCERPT).join(""),
      });
    }
  }

  return {
    today: dayIn(zone, now),
    tasks,
    closed,
    mail: letters
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_LETTERS)
      .map((letter, index) => ({
        ref: `m${index + 1}`,
        account: letter.account,
        thread: letter.threadId,
        from: cut(letter.participants.map((p) => p.name || p.address).slice(0, 3).join(", "), 200),
        subject: cut(letter.subject ?? "", 200),
        day: dayIn(zone, letter.at),
        unread: letter.unread,
        start: cut(letter.snippet ?? "", 200),
      })),
    notes,
  };
}

/** The facts as they are sent: everything but the ids. */
export function factsToSend(facts: CodexFacts) {
  return {
    today: facts.today,
    tasks: facts.tasks.map((task) => without(task, "id", "page")),
    closed: facts.closed,
    mail: facts.mail.map((letter) => without(letter, "account", "thread")),
    notes: facts.notes.map((note) => without(note, "page")),
  };
}

function without<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const rest = { ...value };
  for (const key of keys) delete rest[key];
  return rest;
}
