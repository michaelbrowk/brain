"use client";

import { DEFAULT_PAGE_ICON } from "@/lib/constants";
import { formatAgo } from "@/lib/format-ago";
import type { FlatPage } from "@/lib/home/pages";
import { HubRow } from "../hub-row";
import { AiChip } from "../ui/ai-chip";
import { Empty } from "../ui/empty";

/** What changed since this browser was last here. The label is honest about
 *  its source: a local visit marker, not activity across devices.
 *
 *  THE PAGE THIS DEVICE WAS LAST ON IS THE FIRST ROW, not a block of its own.
 *  It carries who wrote the page last, because the feed drops it and this is
 *  then the only row the page has: without the author a visitor's edit would
 *  go unattributed everywhere. */
export function RecentWidget({
  continuePage,
  activity,
  latestChange,
  lastVisit,
  expanded,
  onToggle,
  onSelect,
}: {
  continuePage: FlatPage | null;
  activity: readonly FlatPage[];
  latestChange: FlatPage | null;
  lastVisit: number | null;
  expanded: boolean;
  onToggle: () => void;
  onSelect: (id: string) => void;
}) {
  const room = recentRoom(continuePage !== null);
  const feed = expanded ? activity : activity.slice(0, room);
  const splitIdx = lastVisit
    ? feed.findIndex((page) => new Date(page.updated).getTime() <= lastVisit)
    : -1;
  const ago = (iso: string) => formatAgo(iso, { compact: true });
  return (
    <section className="brain-widget-content" data-hub-recent>
      <h2 className="brain-widget-label">Since this device was last open</h2>
      {feed.length === 0 && !continuePage && (
        <Empty
          icon="clock-circle-linear"
          title="Nothing changed this week"
          // The notebook is not empty here, so a quiet week is not the whole
          // story. Dating the last change says which of the two this is.
          hint={latestChange ? `Last change ${formatAgo(latestChange.updated)}` : undefined}
          className="brain-widget-empty"
        />
      )}
      {continuePage && (
        <div data-hub-continue>
          <PageRow
            page={continuePage}
            onSelect={onSelect}
            actor={continuePage.updatedBy}
            actorName={continuePage.updatedByName}
            trailing={ago(continuePage.updated)}
          />
        </div>
      )}
      {feed.map((page, index) => (
        <div key={page.id}>
          {index === splitIdx && index > 0 && (
            <div className="my-1.5 flex items-center gap-2">
              <span className="h-px flex-1 bg-hair-soft" />
              <span className="text-label text-ink-3">Last opened here</span>
              <span className="h-px flex-1 bg-hair-soft" />
            </div>
          )}
          <PageRow
            page={page}
            onSelect={onSelect}
            isNew={lastVisit != null && new Date(page.created).getTime() > lastVisit}
            actor={page.updatedBy}
            actorName={page.updatedByName}
            trailing={ago(page.updated)}
          />
        </div>
      ))}
      {activity.length > room && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="-mx-2 mt-0.5 self-start rounded-sm px-2 py-1 text-[12px] text-ink-3 transition-colors hover:bg-fill-hover hover:text-ink-2"
        >
          {expanded ? "Show less" : `Review all (${activity.length})`}
        </button>
      )}
    </section>
  );
}

/** Rows the feed gets in the large tile, which holds six lines and the page
 *  this device was last on takes one of them. */
export function recentRoom(hasContinue: boolean): number {
  return hasContinue ? 5 : 6;
}

/** How many grid rows an unfolded list needs: 38 a line, 90 of label, rule
 *  and foot, over tiles that are at least 178 apart. */
export function recentSpan(lines: number): number {
  return Math.max(2, Math.ceil((lines * 38 + 90) / 178));
}

export function PageRow({
  page,
  onSelect,
  trailing,
  isNew = false,
  actor,
  actorName,
}: {
  page: FlatPage;
  onSelect: (id: string) => void;
  trailing?: string;
  isNew?: boolean;
  actor?: "me" | "claude" | "visitor";
  actorName?: string;
}) {
  return (
    <HubRow
      onClick={() => onSelect(page.id)}
      glyph={page.icon ?? DEFAULT_PAGE_ICON}
      trailing={trailing || undefined}
    >
      {isNew && (
        <span
          aria-label="new since your last visit"
          className="size-1.5 shrink-0 rounded-full bg-ink"
        />
      )}
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{page.title}</span>
      {page.kind === "app" && <AiChip />}
      {actor === "claude" && (
        <span className="shrink-0 rounded-xs border border-line px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
          Brain AI
        </span>
      )}
      {/* A page carrying updatedBy: "visitor" with no name is something the
          mint cannot produce and a hand-edited file can. The name is the
          visitor's own text up to 40 characters, so the badge takes the
          title's treatment and shrinks rather than pushing the row wide.
          It is also capped: the title's flex basis is 0, which gives it a
          shrink weight of 0, so without a cap the badge absorbs the whole
          overflow and the title renders at zero width. The row's job is to
          name the page; the name is the annotation. */}
      {actor === "visitor" && (
        <span
          title={actorName ? `edited by ${actorName}` : undefined}
          className="min-w-0 max-w-[45%] truncate rounded-xs border border-line px-1.5 py-0.5 text-[10px] text-ink-2"
        >
          {actorName ? `edited by ${actorName}` : "edited by a visitor"}
        </span>
      )}
    </HubRow>
  );
}
