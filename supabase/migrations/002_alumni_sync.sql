-- Send verified emails to the alumni site's student list.
create extension if not exists pg_net;
create extension if not exists pg_cron;

alter table public.submissions
  add column if not exists synced_at   timestamptz,
  add column if not exists sync_status text;

create or replace function public.pending_sync()
returns table (student_id text, email text) language sql stable security definer set search_path = '' as $$
  select student_id, email from public.submissions where synced_at is null order by verified_at limit 200
$$;

create or replace function public.mark_synced(p jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.submissions s set synced_at = now(), sync_status = x->>'status'
    from jsonb_array_elements(coalesce(p, '[]'::jsonb)) x
   where s.student_id = x->>'student_id'
     and x->>'status' in ('set','same','has_other_email','claimed','not_found','bad_email');
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.pending_sync(), public.mark_synced(jsonb) from public, anon, authenticated;
grant execute on function public.pending_sync(), public.mark_synced(jsonb) to service_role;

-- Kick the sync right after each new submission (sent after commit).
create or replace function public.kick_alumni_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://bpvrsigvdbfjmnqbkwfr.supabase.co/functions/v1/sync-alumni',
    body := '{}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb);
  return null;
end $$;
revoke all on function public.kick_alumni_sync() from public, anon, authenticated;

drop trigger if exists submissions_alumni_sync on public.submissions;
create trigger submissions_alumni_sync after insert on public.submissions
  for each row execute function public.kick_alumni_sync();

-- Retry anything still pending every 10 minutes.
select cron.schedule('alumni-sync-retry', '*/10 * * * *', $c$
  select net.http_post(
    url := 'https://bpvrsigvdbfjmnqbkwfr.supabase.co/functions/v1/sync-alumni',
    body := '{}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb)
  where exists (select 1 from public.submissions where synced_at is null);
$c$);
