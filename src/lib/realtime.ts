"use client";

export type RealtimeState = "off" | "connecting" | "live" | "error";

export function realtimeConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

/**
 * Subscribes to Supabase Realtime change notifications. The payload is not
 * trusted for display; any change just triggers a re-query through the API so
 * the client always shows validated, filtered, deduplicated data.
 * supabase-js is loaded lazily, so dev mode never downloads it.
 */
export function subscribeToDisasterChanges(onChange: () => void, onState: (s: RealtimeState) => void): () => void {
  if (!realtimeConfigured()) {
    onState("off");
    return () => {};
  }
  let cancelled = false;
  let cleanup = () => {};
  onState("connecting");
  import("@supabase/supabase-js").then(({ createClient }) => {
    if (cancelled) return;
    const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const channel = client
      .channel("disaster-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "disaster_events" }, () => onChange())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "providers" }, () => onChange())
      .subscribe((status) => onState(status === "SUBSCRIBED" ? "live" : status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "error" : "connecting"));
    cleanup = () => void client.removeChannel(channel);
  }).catch(() => onState("error"));
  return () => {
    cancelled = true;
    cleanup();
  };
}
