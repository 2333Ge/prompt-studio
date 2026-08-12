"use client";

import { useEffect, useRef } from "react";
import { getDataSourceMode } from "@/lib/repositories/active";

/** In cloud mode, re-run callback when the tab becomes visible / focused. */
export function useCloudDataRefresh(onRefresh: () => void) {
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    const run = () => {
      if (getDataSourceMode() !== "cloud") return;
      onRefreshRef.current();
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") run();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", run);
    window.addEventListener("pageshow", run);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", run);
      window.removeEventListener("pageshow", run);
    };
  }, []);
}
