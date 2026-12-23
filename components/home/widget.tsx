"use client";

import * as Context from "@radix-ui/react-context-menu";
import { motion, useReducedMotion } from "framer-motion";
import type { ReactNode } from "react";
import type { HomePlace } from "@/lib/home/model";
import type { WidgetSize } from "@/lib/home/rank";
import { DUR, EASE_OUT, SPRING_DEAL } from "@/lib/motion";
import { Icon } from "../ui/icon";

/** One tile on Home: the card, its size, its place, and the menu that pins or
 *  hides it. What is inside owns its own label and its own presses.
 *
 *  ONE MENU, TWO WAYS IN. A right click or a long press opens it where the
 *  pointer is, which is the phone's own gesture for a widget; the "…" that
 *  shows on hover and on focus asks for the same menu, for whoever has
 *  neither.
 *
 *  `layout="position"` carries a tile to a new cell without stretching the
 *  words in it. Reduced motion takes the travel away and keeps the fade. */
export function Widget({
  id,
  name,
  size,
  tone = "card",
  index = 0,
  rows,
  pinned = false,
  source,
  onPlace,
  children,
}: {
  id: string;
  /** What the menu and a screen reader call it. */
  name: string;
  size: WidgetSize;
  tone?: "card" | "sticker" | "photo";
  /** Place in the first arrival, for the stagger. */
  index?: number;
  /** Grid rows, where a reader has unfolded the tile past its own size. */
  rows?: number;
  pinned?: boolean;
  /** Who wrote the tile, when it was not Brain. */
  source?: string;
  onPlace: (place: HomePlace) => void;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;
  return (
    <Context.Root>
      <Context.Trigger asChild>
        <motion.div
          className="brain-widget"
          data-widget={id}
          data-size={size}
          data-tone={tone}
          style={rows === undefined ? undefined : { gridRow: `span ${rows}` }}
          layout={reduce ? false : "position"}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
          transition={{
            duration: DUR.page,
            ease: EASE_OUT,
            delay: reduce ? 0 : 0.03 * Math.min(index, 7),
            layout: SPRING_DEAL,
          }}
        >
          {children}
          <button
            type="button"
            className="brain-widget-more"
            aria-label={`${name}: options`}
            aria-haspopup="menu"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              event.currentTarget.dispatchEvent(
                new MouseEvent("contextmenu", {
                  bubbles: true,
                  cancelable: true,
                  clientX: box.left,
                  clientY: box.bottom + 4,
                }),
              );
            }}
          >
            <Icon name="menu-dots-bold" size={16} />
          </button>
        </motion.div>
      </Context.Trigger>
      <Context.Portal>
        <Context.Content
          collisionPadding={8}
          className="brain-menu z-[var(--z-modal)] w-[184px]"
          onKeyDown={(event) => event.stopPropagation()}
        >
          {source && <Context.Label className="brain-menu-label truncate">{source}</Context.Label>}
          <Context.Item
            className="brain-menu-item"
            onSelect={() => onPlace(pinned ? "auto" : "pinned")}
          >
            <Icon name={pinned ? "pin-bold" : "pin-linear"} size={16} className="brain-menu-icon" />
            {pinned ? "Unpin" : "Pin"}
          </Context.Item>
          <Context.Item className="brain-menu-item" onSelect={() => onPlace("hidden")}>
            <Icon name="eye-closed-linear" size={16} className="brain-menu-icon" />
            Hide
          </Context.Item>
        </Context.Content>
      </Context.Portal>
    </Context.Root>
  );
}
