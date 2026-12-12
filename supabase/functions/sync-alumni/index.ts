// Sends verified, not-yet-synced submissions to the alumni site.
// Needs secret WAITLIST_SYNC_KEY (same value as in the alumni project).
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALUMNI = "https://hstjsaktlmvhwiqbirgh.supabase.co/functions/v1/waitlist-sync";
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

Deno.serve(async () => {
  const key = Deno.env.get("WAITLIST_SYNC_KEY") ?? "";
  if (key.length < 16) return json({ status: "not_configured" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data: items, error } = await db.rpc("pending_sync");
  if (error) return json({ status: "db_error" }, 500);
  if (!items?.length) return json({ status: "ok", sent: 0 });
  const r = await fetch(ALUMNI, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-sync-key": key },
    body: JSON.stringify({ items }),
  });
  if (!r.ok) return json({ status: "alumni_error", code: r.status }, 502);
  const { results } = await r.json();
  const { data: marked } = await db.rpc("mark_synced", { p: results });
  const counts: Record<string, number> = {};
  for (const x of results ?? []) counts[x.status] = (counts[x.status] ?? 0) + 1;
  return json({ status: "ok", sent: items.length, marked, counts });
});
