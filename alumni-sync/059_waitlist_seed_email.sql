-- Runs in the ALUMNI project (hstjsaktlmvhwiqbirgh).
-- Sets seed_email for a student ID from the waitlist form, only when the ID
-- is unclaimed and has no email yet. Service role only.
create or replace function public.waitlist_set_seed_email(p_student_id text, p_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  r public.student_id_registry;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' then return 'bad_email'; end if;
  select * into r from public.student_id_registry
   where student_id = btrim(coalesce(p_student_id, '')) for update;
  if not found then return 'not_found'; end if;
  if r.claim_status <> 'available' or r.claimed_profile_id is not null then return 'claimed'; end if;
  if nullif(btrim(coalesce(r.seed_email, '')), '') is not null then
    return case when lower(btrim(r.seed_email)) = v_email then 'same' else 'has_other_email' end;
  end if;
  update public.student_id_registry set seed_email = v_email, updated_at = now() where id = r.id;
  return 'set';
end $$;
revoke all on function public.waitlist_set_seed_email(text, text) from public, anon, authenticated;
grant execute on function public.waitlist_set_seed_email(text, text) to service_role;
