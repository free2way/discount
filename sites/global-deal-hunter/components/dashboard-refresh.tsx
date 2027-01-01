"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const REFRESH_INTERVAL_MS = 2 * 60_000;

export default function DashboardRefresh() {
  const router = useRouter();

  useEffect(() => {
    let lastCheckAt = Date.now();

    function refreshIfDue() {
      const now = Date.now();
      if (document.visibilityState !== "visible" || now - lastCheckAt < REFRESH_INTERVAL_MS) return;
      lastCheckAt = now;
      router.refresh();
    }

    const timer = window.setInterval(refreshIfDue, REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", refreshIfDue);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfDue);
    };
  }, [router]);

  return null;
}
