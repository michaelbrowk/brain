"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { ReactNode } from "react";
import type { WidgetSize } from "@/lib/home/rank";
import { DUR, EASE_OUT, SPRING_DEAL } from "@/lib/motion";

/** One tile on Home: the card, its size, its place. What is inside owns its
 *  own label and its own presses.
 *
 *  `layout="position"` carries a tile to a new cell without stretching the
 *  words in it. Reduced motion takes the travel away and keeps the fade. */
export function Widget({
  id,
  size,
  tone = "card",
  index = 0,
  rows,
  children,
}: {
  id: string;
  size: WidgetSize;
  tone?: "card" | "sticker" | "photo";
  /** Place in the first arrival, for the stagger. */
  index?: number;
  /** Grid rows, where a reader has unfolded the tile past its own size. */
  rows?: number;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;
  return (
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
    </motion.div>
  );
}
