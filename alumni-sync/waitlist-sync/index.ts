// ALUMNI project edge function. Receives verified waitlist emails.
// Needs secret WAITLIST_SYNC_KEY (same value as in the waitlist project).
import { createClient } from "jsr:@supabase/supabase-js@2";

const enc = new TextEncoder();
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
function same(a: string, b: string) {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const key = Deno.env.get("WAITLIST_SYNC_KEY") ?? "";
  if (key.length < 16) return json({ error: "not_configured" }, 503);
  if (!same(req.headers.get("x-sync-key") ?? "", key)) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const items = Array.isArray(body?.items) ? body.items.slice(0, 500) : [];
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const results = [];
  for (const it of items) {
    const sid = String(it?.student_id ?? ""), email = String(it?.email ?? "");
    const { data, error } = await db.rpc("waitlist_set_seed_email", { p_student_id: sid, p_email: email });
    results.push({ student_id: sid, status: error ? "error" : data });
  }
  return json({ results });
});
