-- BBA 08-11 email collection: roster, one-time codes, verified submissions.
-- All tables are closed to the public (RLS on, no policies). The site only
-- calls the functions below; codes are issued by the send-otp edge function.

create extension if not exists pgcrypto with schema extensions;

create table public.roster (
  student_id text primary key,
  name       text not null,
  batch      int  not null check (batch between 1 and 99)
);

create table public.submissions (
  student_id  text primary key references public.roster(student_id),
  email       text not null unique,
  verified_at timestamptz not null default now()
);

create table public.otps (
  id         uuid primary key default gen_random_uuid(),
  student_id text not null references public.roster(student_id),
  email      text not null,
  code_hash  text not null,
  attempts   int  not null default 0,
  used       boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes'
);
create index otps_student_idx on public.otps (student_id, created_at desc);

alter table public.roster      enable row level security;
alter table public.submissions enable row level security;
alter table public.otps        enable row level security;
revoke all on public.roster, public.submissions, public.otps from anon, authenticated;

create or replace function public.mask_email(e text) returns text
language sql immutable set search_path = '' as $$
  select left(split_part(e, '@', 1), 2) || '•••@' || split_part(e, '@', 2)
$$;

-- Name and batch for an ID, shown under the ID field.
create or replace function public.lookup_student(p_student_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object(
        'found', true, 'name', r.name, 'batch', r.batch,
        'submitted', s.student_id is not null,
        'email', case when s.email is null then null else public.mask_email(s.email) end)
     from public.roster r left join public.submissions s using (student_id)
     where r.student_id = btrim(p_student_id)),
    jsonb_build_object('found', false))
$$;

-- Service role only: makes a 6-digit code and returns it for emailing.
create or replace function public.issue_otp(p_student_id text, p_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id    text := btrim(p_student_id);
  v_email text := lower(btrim(p_email));
  v_name  text;
  v_last  timestamptz;
  v_code  text;
  v_otp   uuid;
begin
  select name into v_name from public.roster where student_id = v_id;
  if v_name is null then return jsonb_build_object('status', 'not_found'); end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('status', 'invalid_email'); end if;
  if exists (select 1 from public.submissions where student_id = v_id) then
    return jsonb_build_object('status', 'already_submitted'); end if;
  if exists (select 1 from public.submissions where email = v_email) then
    return jsonb_build_object('status', 'email_taken'); end if;

  select max(created_at) into v_last from public.otps where student_id = v_id;
  if v_last > now() - interval '60 seconds' then
    return jsonb_build_object('status', 'wait',
      'retry_after', ceil(extract(epoch from v_last + interval '60 seconds' - now()))); end if;
  if (select count(*) from public.otps where student_id = v_id and created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'too_many'); end if;

  update public.otps set used = true where student_id = v_id and not used;
  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  insert into public.otps (student_id, email, code_hash)
    values (v_id, v_email, extensions.crypt(v_code, extensions.gen_salt('bf')))
    returning id into v_otp;
  return jsonb_build_object('status', 'ok', 'otp_id', v_otp, 'code', v_code, 'name', v_name, 'email', v_email);
end $$;

create or replace function public.invalidate_otp(p_otp_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.otps set used = true where id = p_otp_id
$$;

-- Checks the code and saves the verified email against the ID.
create or replace function public.verify_and_submit(p_student_id text, p_email text, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id    text := btrim(p_student_id);
  v_email text := lower(btrim(p_email));
  v_otp   public.otps;
  v_name  text;
  v_batch int;
begin
  if exists (select 1 from public.submissions where student_id = v_id) then
    return jsonb_build_object('status', 'already_submitted'); end if;
  select * into v_otp from public.otps
   where student_id = v_id and email = v_email and not used
   order by created_at desc limit 1 for update;
  if v_otp.id is null then return jsonb_build_object('status', 'no_code'); end if;
  if v_otp.expires_at < now() then return jsonb_build_object('status', 'expired'); end if;
  if v_otp.attempts >= 5 then return jsonb_build_object('status', 'too_many'); end if;
  if extensions.crypt(btrim(p_code), v_otp.code_hash) <> v_otp.code_hash then
    update public.otps set attempts = attempts + 1 where id = v_otp.id;
    return jsonb_build_object('status', 'wrong_code', 'left', 4 - v_otp.attempts);
  end if;
  update public.otps set used = true where id = v_otp.id;
  if exists (select 1 from public.submissions where email = v_email) then
    return jsonb_build_object('status', 'email_taken'); end if;
  insert into public.submissions (student_id, email) values (v_id, v_email);
  select name, batch into v_name, v_batch from public.roster where student_id = v_id;
  return jsonb_build_object('status', 'ok', 'name', v_name, 'batch', v_batch);
end $$;

-- Service role only: full list for the dashboard.
create or replace function public.export_rows()
returns table (batch int, student_id text, name text, email text, verified_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.batch, r.student_id, r.name, s.email, s.verified_at
  from public.roster r left join public.submissions s using (student_id)
  order by r.batch, r.student_id
$$;

revoke all on function public.issue_otp(text, text), public.invalidate_otp(uuid), public.export_rows()
  from public, anon, authenticated;
revoke all on function public.lookup_student(text), public.verify_and_submit(text, text, text) from public;
grant execute on function public.lookup_student(text), public.verify_and_submit(text, text, text) to anon, authenticated;
grant execute on function public.issue_otp(text, text), public.invalidate_otp(uuid), public.export_rows() to service_role;
