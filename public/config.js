// Public values only (the publishable key is meant to be in the browser).
window.APP_CONFIG = {
  supabaseUrl: 'https://bpvrsigvdbfjmnqbkwfr.supabase.co',
  publishableKey: 'sb_publishable_MdNrsAfyZv5NoO1JZ5kr1A_OobxReaL',
};

window.api = {
  async rpc(fn, args) {
    const c = window.APP_CONFIG;
    const r = await fetch(`${c.supabaseUrl}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: c.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!r.ok) throw new Error(`rpc ${fn} ${r.status}`);
    return r.json();
  },
  async fn(name, body) {
    const c = window.APP_CONFIG;
    const r = await fetch(`${c.supabaseUrl}/functions/v1/${name}`, {
      method: 'POST',
      headers: { apikey: c.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await r.json(); } catch { /* empty */ }
    return data;
  },
};
