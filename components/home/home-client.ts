"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import type { HomePlace, HomeState } from "@/lib/home/model";

const EMPTY: HomeState = { headline: null, widgets: [], pinned: [], hidden: [] };

/** The last answer this tab had, so coming back to Home draws it at once. */
let last: HomeState | null = null;

/** Home's own state. `ready` is false until the first answer or the first
 *  failure, after which Home stands without it: a widget that cannot be read
 *  is a widget that is not there, never a Home that does not open. */
export function useHome(refreshToken: number): {
  home: HomeState;
  ready: boolean;
  /** False when the write did not land, and the tile is back where it was. */
  place: (id: string, place: HomePlace) => Promise<boolean>;
} {
  const [home, setHome] = useState<HomeState | null>(last);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const response = await apiFetch("/api/home");
        if (!response.ok) throw new Error("home");
        const answer = (await response.json()) as HomeState;
        // Something that is not Home's state, from a proxy or an older
        // server, is no answer: Home stands on its own tiles.
        if (!Array.isArray(answer?.widgets)) throw new Error("home");
        last = answer;
        if (live) setHome(answer);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [refreshToken]);

  const place = useCallback(
    async (id: string, to: HomePlace) => {
      const before = home ?? EMPTY;
      const without = (ids: readonly string[]) => ids.filter((held) => held !== id);
      const next: HomeState = {
        ...before,
        pinned: to === "pinned" ? [...without(before.pinned), id] : without(before.pinned),
        hidden: to === "hidden" ? [...without(before.hidden), id] : without(before.hidden),
      };
      last = next;
      setHome(next);
      try {
        const response = await apiFetch("/api/home", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, place: to }),
        });
        if (!response.ok) throw new Error("home");
        return true;
      } catch {
        last = before;
        setHome(before);
        return false;
      }
    },
    [home],
  );

  return { home: home ?? EMPTY, ready: home !== null || failed, place };
}

/** For tests: forget the last answer. */
export function resetHome(): void {
  last = null;
}
