// Emails a 6-digit code to the address a student typed.
// POST { student_id, email } -> { status: 'sent', email } | { status: <reason>, ... }
//
// Sending uses one of two setups, set as Edge Function secrets:
//   Gmail API:  GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER
//   Gmail SMTP: SMTP_USER (the Gmail address) and SMTP_PASS (a Gmail app password)
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import nodemailer from 'npm:nodemailer@6.9.16';

const SENDER_NAME = 'IBA RU';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const mask = (e: string) => { const [l, d] = e.split('@'); return `${l.slice(0, 2)}•••@${d}`; };
const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

function bodies(code: string, name: string) {
  const first = name.split(/\s+/).find((w) => !/^(md|mst|mohd|mr|mrs|ms|dr|sk)\.?$/i.test(w)) || name;
  const subject = `${code} is your IBA RU verification code`;
  const text = `Hi ${first},\r\n\r\nYour code: ${code}\r\n\r\nIt works for 10 minutes. Enter it on the form to confirm your email.\r\n\r\nIf you didn't ask for this, you can ignore this email.\r\n\r\nIBA, University of Rajshahi`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0f172a">
<p>Hi ${first.replace(/[<>&"]/g, '')},</p><p>Use this code to confirm your email on the IBA RU form.</p>
<p style="font-size:32px;font-weight:700;letter-spacing:8px;background:#f1f5f9;border-radius:10px;padding:14px;text-align:center">${code}</p>
<p>It works for 10 minutes. If you didn't ask for this, you can ignore this email.</p>
<p style="color:#64748b;font-size:13px">IBA, University of Rajshahi</p></div>`;
  return { subject, text, html };
}

async function sendViaGmailApi(to: string, m: { subject: string; text: string; html: string }) {
  const env = (k: string) => Deno.env.get(k)!;
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('GMAIL_CLIENT_ID'), client_secret: env('GMAIL_CLIENT_SECRET'),
      refresh_token: env('GMAIL_REFRESH_TOKEN'), grant_type: 'refresh_token',
    }),
  }).then((r) => r.json());
  if (!t.access_token) throw new Error(`token: ${t.error_description || t.error}`);
  const boundary = `b-${crypto.randomUUID()}`;
  const raw = [
    `From: "${SENDER_NAME}" <${env('GMAIL_SENDER')}>`, `To: <${to}>`,
    `Subject: =?UTF-8?B?${b64(m.subject)}?=`, 'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', b64(m.text),
    `--${boundary}`, 'Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', b64(m.html),
    `--${boundary}--`, '',
  ].join('\r\n');
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }),
  });
  if (!r.ok) throw new Error(`gmail ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

async function sendViaSmtp(to: string, m: { subject: string; text: string; html: string }) {
  const user = Deno.env.get('SMTP_USER')!;
  const transport = nodemailer.createTransport({
    host: Deno.env.get('SMTP_HOST') || 'smtp.gmail.com', port: 465, secure: true,
    auth: { user, pass: Deno.env.get('SMTP_PASS')! },
  });
  await transport.sendMail({ from: `"${SENDER_NAME}" <${user}>`, to, ...m });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let studentId = '', email = '';
  try { const b = await req.json(); studentId = String(b?.student_id || ''); email = String(b?.email || ''); } catch { /* below */ }
  if (!studentId || !email) return json({ status: 'bad_request' }, 400);

  const hasApi = !!Deno.env.get('GMAIL_REFRESH_TOKEN');
  const hasSmtp = !!Deno.env.get('SMTP_PASS');
  if (!hasApi && !hasSmtp) return json({ status: 'not_configured' }, 503);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc('issue_otp', { p_student_id: studentId, p_email: email });
  if (error) { console.error('issue_otp', error.message); return json({ status: 'error' }, 500); }
  if (data?.status !== 'ok') return json(data);

  try {
    const m = bodies(String(data.code), String(data.name));
    if (hasApi) await sendViaGmailApi(String(data.email), m); else await sendViaSmtp(String(data.email), m);
  } catch (e) {
    await db.rpc('invalidate_otp', { p_otp_id: data.otp_id });
    console.error('send failed', e instanceof Error ? e.message : String(e));
    return json({ status: 'send_failed' }, 502);
  }
  return json({ status: 'sent', email: mask(String(data.email)) });
});
