"use client";

import { monthCells, type StuckTask, type WeekSummary } from "@/lib/home/signals";
import { monthNameOf, weekdayOf } from "../tasks-lists";

/** A tile that is one press, or plain where there is nowhere to go. */
function Press({
  onClick,
  label,
  className,
  children,
}: {
  onClick?: () => void;
  label: string;
  className: string;
  children: React.ReactNode;
}) {
  if (!onClick) return <div className={className}>{children}</div>;
  return (
    <button type="button" aria-label={label} className={className} onClick={onClick}>
      {children}
    </button>
  );
}

const WEEKDAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

export function CalendarWidget({ today }: { today: string }) {
  const cells = monthCells(today);
  const date = Number(today.slice(8, 10));
  return (
    <div className="brain-calendar" role="img" aria-label={`${date} ${monthNameOf(today)}`}>
      <p className="brain-calendar-month">{monthNameOf(today)}</p>
      <div className="brain-calendar-grid">
        {WEEKDAY_LETTERS.map((letter, index) => (
          <span key={index} data-head>
            {letter}
          </span>
        ))}
        {cells.map((day, index) => (
          <span
            key={index}
            data-weekend={index % 7 > 4 ? "" : undefined}
            data-today={day === date ? "" : undefined}
          >
            {day}
          </span>
        ))}
      </div>
    </div>
  );
}

export function WeekWidget({ week, onOpen }: { week: WeekSummary; onOpen?: () => void }) {
  const top = Math.max(1, ...week.days.map((day) => day.count));
  const change = week.total - week.previous;
  const compared =
    change === 0
      ? "Same as last week"
      : `${Math.abs(change)} ${change > 0 ? "more" : "fewer"} than last week`;
  return (
    <Press
      className="brain-widget-press brain-week"
      label={`Closed this week: ${week.total}. ${compared}`}
      onClick={onOpen}
    >
      <span className="brain-week-words">
        <span className="brain-widget-label">Closed this week</span>
        <strong className="brain-widget-number">{week.total}</strong>
        <span className="brain-widget-note">{compared}</span>
      </span>
      <span className="brain-week-bars" aria-hidden>
        {week.days.map((day, index) => (
          <span key={day.day} data-today={index === 6 ? "" : undefined}>
            <span className="brain-week-track">
              <i style={{ height: `${Math.max(4, (day.count / top) * 100)}%` }} />
            </span>
            {weekdayOf(day.day)}
          </span>
        ))}
      </span>
    </Press>
  );
}

export function StuckWidget({ stuck, onOpen }: { stuck: StuckTask; onOpen?: () => void }) {
  return (
    <Press
      className="brain-widget-press brain-stuck"
      label={`Untouched for ${stuck.days} days: ${stuck.task.title}`}
      onClick={onOpen}
    >
      <span className="brain-widget-label">Untouched</span>
      <strong className="brain-widget-number">
        {stuck.days}
        <small>days</small>
      </strong>
      <span className="brain-widget-title">{stuck.task.title}</span>
    </Press>
  );
}

export function StickerWidget({
  text,
  title,
  onOpen,
}: {
  text: string;
  title: string;
  onOpen: () => void;
}) {
  return (
    <Press className="brain-widget-press brain-note" label={`Sticker on ${title}: ${text}`} onClick={onOpen}>
      <span className="brain-note-text">{text}</span>
      <span className="brain-widget-label">{title}</span>
    </Press>
  );
}

export function PhotoWidget({
  cover,
  title,
  onOpen,
}: {
  cover: string;
  title: string;
  onOpen: () => void;
}) {
  return (
    <Press className="brain-widget-press brain-photo" label={`Open ${title}`} onClick={onOpen}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={cover} alt="" loading="lazy" draggable={false} />
      <span className="brain-widget-label">{title}</span>
    </Press>
  );
}
