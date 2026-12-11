// Dashboard data. POST { password } -> { rows: [{ batch, student_id, name, email, verified_at }] }
// The password is the ADMIN_PASSWORD Edge Function secret, set in the Supabase dashboard.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function digest(s: string) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}
async function same(a: string, b: string) {
  const [x, y] = [await digest(a), await digest(b)];
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const secret = Deno.env.get('ADMIN_PASSWORD');
  if (!secret || secret.length < 8) return json({ status: 'not_configured' }, 503);
  let password = '';
  try { password = String((await req.json())?.password || ''); } catch { /* below */ }
  if (!(await same(password, secret))) {
    await new Promise((r) => setTimeout(r, 1500));
    return json({ status: 'wrong_password' }, 401);
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc('export_rows');
  if (error) return json({ status: 'error' }, 500);
  return json({ status: 'ok', rows: data });
});
