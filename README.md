# BBA 08–11 email collection

Standalone form for IBA, University of Rajshahi students of BBA 08 to BBA 11:
student ID (shows name and batch), email, OTP by email, submit. A password-protected
dashboard (`/admin`) downloads names, IDs and emails by batch as CSV.

- `docs/` static site (GitHub Pages from /docs, or Vercel; no build step). Supabase URL and publishable key in `docs/config.js`.
- `supabase/migrations/001_schema.sql` tables and functions. The roster is seeded separately (not in this repo).
- `supabase/functions/send-otp` emails the code; `supabase/functions/admin-export` serves the dashboard.

Edge Function secrets (Supabase dashboard > Edge Functions > Secrets):
- `ADMIN_PASSWORD` dashboard password (8+ characters)
- Email, one of:
  - `SMTP_USER` (Gmail address) + `SMTP_PASS` (Gmail app password), or
  - `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER`
