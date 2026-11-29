"use client";

import { useEffect } from "react";
import { ALERT_RADIUS_KM, loadSeen, nearbySevere, saveSeen, unseen } from "@/lib/alerts";
import type { DisasterEvent } from "@/lib/types";

/**
 * Watches incoming data and announces severe incidents near the viewer, once per device.
 * Renders nothing; reports through onAlert so the parent owns the visible toast.
 */
export default function NearbyAlerts({
  events,
  user,
  onAlert,
}: {
  events: DisasterEvent[];
  user: { lat: number; lon: number } | null;
  onAlert: (message: string) => void;
}) {
  useEffect(() => {
    if (!user) return;
    const seen = loadSeen();
    const fresh = unseen(nearbySevere(events, user), seen);
    if (!fresh.length) return;
    saveSeen([...seen, ...fresh.map((a) => a.event.id)]);
    const n = fresh.length;
    onAlert(`${n} new severe incident${n === 1 ? "" : "s"} within ${ALERT_RADIUS_KM.toLocaleString()} km of you`);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("Severe incident nearby", {
        body: fresh.slice(0, 3).map((a) => `${a.event.title} — ${Math.round(a.distanceKm).toLocaleString()} km`).join("\n"),
        tag: "dw-nearby",
      });
    }
  }, [events, user, onAlert]);
  return null;
}
