"use client";

import { useEffect, useRef } from "react";
import { subscribeLocalDataChanged } from "@/lib/sync/engine";

/** Re-run callback when background cloud sync applies remote changes to IndexedDB. */
export function useCloudDataRefresh(onRefresh: () => void) {
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    return subscribeLocalDataChanged(() => {
      onRefreshRef.current();
    });
  }, []);
}
