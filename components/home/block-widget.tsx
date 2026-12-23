"use client";

import { useState } from "react";
import type { HomeAction, HomeBlock, HomeWidgetRecord } from "@/lib/home/model";

/** A TILE AN AGENT DESCRIBED. Every word goes in as text, every size and
 *  colour is the grid's own, so there is nothing an agent can write that draws
 *  differently from the tile beside it. `lib/home/model.ts` holds the heights
 *  these blocks are measured at: a change to one is a change to both. */
export function BlockWidget({
  widget,
  stale,
  onAct,
}: {
  widget: HomeWidgetRecord;
  /** A press that has already had its answer reads as done and is off. */
  stale: (action: HomeAction) => boolean;
  onAct: (action: HomeAction) => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const act = async (action: HomeAction) => {
    if (busy) return;
    setBusy(true);
    try {
      await onAct(action);
    } catch {
      // The task actions have already said why, and put the row back.
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {widget.background === "picture" && widget.picture && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="brain-block-ground" src={widget.picture} alt="" draggable={false} />
      )}
      <div className="brain-blocks">
        <h2 className="brain-widget-label">{widget.title}</h2>
        {widget.blocks.map((block, index) => (
          <Block key={index} block={block} busy={busy} stale={stale} act={act} />
        ))}
      </div>
    </>
  );
}

function Block({
  block,
  busy,
  stale,
  act,
}: {
  block: HomeBlock;
  busy: boolean;
  stale: (action: HomeAction) => boolean;
  act: (action: HomeAction) => void;
}) {
  switch (block.type) {
    case "text":
      return (
        <p className="brain-block-text" data-strong={block.strong ? "" : undefined}>
          {block.text}
        </p>
      );
    case "number":
      return (
        <div>
          <strong className="brain-widget-number">
            {block.value}
            {block.unit && <small>{block.unit}</small>}
          </strong>
          {block.note && <p className="brain-block-note">{block.note}</p>}
        </div>
      );
    case "list":
      return (
        <ul className="brain-block-list">
          {block.items.map((item, index) => {
            const { action } = item;
            const done = action !== undefined && stale(action);
            const words = (
              <span className="brain-block-words">
                <span>{item.text}</span>
                {item.detail && <small>{item.detail}</small>}
              </span>
            );
            return (
              <li key={index} data-done={done ? "" : undefined}>
                {action && !item.label ? (
                  <button type="button" disabled={done || busy} onClick={() => act(action)}>
                    {words}
                  </button>
                ) : (
                  words
                )}
                {action && item.label && (
                  <button
                    type="button"
                    className="brain-block-button"
                    aria-label={`${item.label}: ${item.text}`}
                    disabled={done || busy}
                    onClick={() => act(action)}
                  >
                    {item.label}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      );
    case "bars": {
      const top = Math.max(...block.items.map((item) => item.value)) || 1;
      return (
        <div
          className="brain-block-bars"
          role="img"
          aria-label={block.items.map((item) => `${item.label} ${item.value}`).join(", ")}
        >
          {block.items.map((item, index) => (
            <span key={index} data-current={item.current ? "" : undefined}>
              <span className="brain-week-track">
                <i style={{ height: `${Math.max(4, (item.value / top) * 100)}%` }} />
              </span>
              {item.label}
            </span>
          ))}
        </div>
      );
    }
    case "progress":
      return (
        <div>
          <div
            className="brain-block-progress"
            role="progressbar"
            aria-label={block.note ?? "Progress"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(block.value * 100)}
          >
            <i style={{ width: `${block.value * 100}%` }} />
          </div>
          {block.note && <p className="brain-block-note">{block.note}</p>}
        </div>
      );
    case "image":
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="brain-block-image" src={block.src} alt={block.alt} draggable={false} />
      );
    case "actions":
      return (
        <div className="brain-block-actions">
          {block.items.map((item, index) => (
            <button
              key={index}
              type="button"
              className="brain-block-button"
              disabled={busy || stale(item.action)}
              onClick={() => act(item.action)}
            >
              {item.label}
            </button>
          ))}
        </div>
      );
  }
}
