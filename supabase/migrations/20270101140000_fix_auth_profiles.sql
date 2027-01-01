-- Non-destructive auth & profile reliability migration.
-- Preserves all existing data, RLS policies, and storage restrictions.

-- Ensure optional academic profile fields remain nullable and defaults support immediate student access.
alter table public.profiles
  alter column register_number drop not null,
  alter column department_id drop not null,
  alter column semester drop not null,
  alter column admission_year drop not null,
  alter column approved set default true;

alter table public.profiles
  add column if not exists suspended boolean not null default false;

-- Replace signup trigger with an idempotent, safe version that never fails on missing optional fields
-- and never trusts client metadata for role/approval/suspension flags.
create or replace function public.register_student()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text := nullif(left(trim(coalesce(m->>'full_name', '')), 100), '');
  v_reg text := nullif(upper(trim(coalesce(m->>'register_number', ''))), '');
  v_dep_raw text := nullif(trim(coalesce(m->>'department_id', '')), '');
  v_sem_raw text := nullif(trim(coalesce(m->>'semester', '')), '');
  v_year_raw text := nullif(trim(coalesce(m->>'admission_year', '')), '');
  v_dep uuid := null;
  v_sem int := null;
  v_year int := null;
begin
  if v_name is null then
    v_name := left(coalesce(nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'Student'), 100);
  end if;

  if v_reg is not null and v_reg !~ '^[A-Z0-9-]{4,32}$' then
    v_reg := null;
  end if;

  if v_dep_raw is not null and v_dep_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_dep from public.departments where id = v_dep_raw::uuid;
  end if;

  if v_sem_raw is not null and v_sem_raw ~ '^[1-8]$' then
    v_sem := v_sem_raw::int;
  end if;

  if v_year_raw is not null and v_year_raw ~ '^(19|20|21)\d{2}$' then
    v_year := v_year_raw::int;
  end if;

  -- Idempotent insert: never overwrite existing profiles and never accept privileged flags from metadata.
  insert into public.profiles(
    id, full_name, register_number, email, department_id, semester, admission_year, approved, suspended, admin
  )
  values(
    new.id, v_name, v_reg, coalesce(new.email, ''), v_dep, v_sem, v_year, true, false, false
  )
  on conflict (id) do nothing;

  return new;
end $$;

revoke execute on function public.register_student() from public, anon, authenticated;

-- Ensure the trigger exists on auth.users.
drop trigger if exists student on auth.users;
create trigger student
  after insert on auth.users
  for each row execute function public.register_student();

-- Backfill any existing auth.users rows that do not yet have a matching profile record.
insert into public.profiles(id, full_name, email, approved, suspended, admin)
select
  u.id,
  left(coalesce(
    nullif(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Student'
  ), 100),
  coalesce(u.email, ''),
  true,
  false,
  false
from auth.users u
where not exists (
  select 1 from public.profiles p where p.id = u.id
)
on conflict (id) do nothing;
