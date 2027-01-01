-- Non-destructive v2 migration: simplified student registration, individual PDF pricing,
-- regulations & site settings, free online reading, and real-time admin analytics.
-- All existing tables and data are preserved.

-- 1. Profiles: optional academic fields, immediate student access after email verification, suspend flag.
alter table public.profiles
  alter column register_number drop not null,
  alter column department_id drop not null,
  alter column semester drop not null,
  alter column admission_year drop not null,
  alter column approved set default true;

alter table public.profiles
  add column if not exists suspended boolean not null default false;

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
    v_name := left(split_part(coalesce(new.email, 'Student'), '@', 1), 100);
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

  -- Never trust metadata for approved, suspended, or admin privileges.
  insert into public.profiles(
    id, full_name, register_number, email, department_id, semester, admission_year, approved, suspended, admin
  )
  values(
    new.id, v_name, v_reg, coalesce(new.email, ''), v_dep, v_sem, v_year, true, false, false
  );
  return new;
end $$;
revoke execute on function public.register_student() from public, anon, authenticated;

-- 2. Academic regulations table managed from the Admin Portal.
create table if not exists public.regulations(
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.regulations enable row level security;
revoke all on public.regulations from public, anon, authenticated;
grant select, insert, update, delete on public.regulations to service_role;
grant select on public.regulations to anon, authenticated;
drop policy if exists visible on public.regulations;
create policy visible on public.regulations for select to anon, authenticated using (active);

-- 3. Site settings table (non-secret portal preferences only).
create table if not exists public.site_settings(
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.site_settings enable row level security;
revoke all on public.site_settings from public, anon, authenticated;
grant select, insert, update, delete on public.site_settings to service_role;

-- 4. Materials: description, per-PDF download price (in paise), allow_download toggle, updated_at.
alter table public.materials
  add column if not exists description text,
  add column if not exists download_price_paise int not null default 0 check (download_price_paise >= 0),
  add column if not exists allow_download boolean not null default true,
  add column if not exists updated_at timestamptz not null default now();

-- 5. Orders & Entitlements: support both plan-based and single-material paid PDF downloads.
alter table public.orders
  alter column plan_id drop not null,
  add column if not exists material_id uuid references public.materials on delete set null;

do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_target_check'
  ) then
    alter table public.orders
      add constraint orders_target_check check (num_nonnulls(plan_id, material_id) >= 1);
  end if;
end $$;

alter table public.entitlements
  alter column plan_id drop not null,
  add column if not exists material_id uuid references public.materials on delete cascade,
  add column if not exists can_download boolean not null default true;

do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'entitlements_target_check'
  ) then
    alter table public.entitlements
      add constraint entitlements_target_check check (num_nonnulls(plan_id, material_id) >= 1);
  end if;
end $$;

create index if not exists entitlements_user_material_idx
  on public.entitlements(user_id, material_id);

-- 6. Access logs indexes for fast admin dashboard analytics.
create index if not exists access_logs_action_created_idx
  on public.access_logs(action, created_at desc);
create index if not exists access_logs_material_action_idx
  on public.access_logs(material_id, action);

-- 7. Update library() to return richer metadata while keeping backward compatibility.
drop function if exists public.library(uuid, jsonb);
create function public.library(uid uuid, filters jsonb)
returns table(
  id uuid,
  title text,
  description text,
  unit int,
  access text,
  download_price_paise int,
  allow_download boolean,
  video text,
  category text,
  subject text,
  code text,
  subject_id uuid,
  category_id uuid,
  pages int,
  size_bytes int,
  saved boolean,
  last_page int,
  created_at timestamptz
)
language sql
stable
as $$
select
  m.id,
  m.title,
  m.description,
  m.unit,
  m.access,
  m.download_price_paise,
  m.allow_download,
  m.video,
  c.name,
  s.name,
  s.code,
  s.id,
  c.id,
  f.pages,
  f.size_bytes,
  b.id is not null,
  l.page,
  m.created_at
from public.materials m
join public.subjects s on m.subject_id = s.id
join public.material_categories c on c.id = m.category_id
left join public.material_files f on f.material_id = m.id
left join public.bookmarks b on b.user_id = uid and b.material_id = m.id
left join lateral (
  select a.page, a.created_at
  from public.access_logs a
  where a.user_id = uid and a.material_id = m.id and a.action = 'read'
  order by a.created_at desc
  limit 1
) l on true
where m.published
  and (m.video is not null or f.id is not null)
  and (filters->>'id' is null or m.id = (filters->>'id')::uuid)
  and (filters->>'subject' is null or s.id = (filters->>'subject')::uuid)
  and (filters->>'category' is null or c.id = (filters->>'category')::uuid)
  and (filters->>'unit' is null or m.unit = (filters->>'unit')::int)
  and (filters->>'mode' is distinct from 'saved' or b.id is not null)
  and (filters->>'mode' is distinct from 'recent' or l.page is not null)
  and exists(
    select 1
    from public.subject_offerings o
    join public.departments d on d.id = o.department_id
    join public.semesters t on t.id = o.semester
    where o.subject_id = s.id
      and d.active
      and t.active
      and (filters->>'department' is null or d.id = (filters->>'department')::uuid)
      and (filters->>'semester' is null or t.id = (filters->>'semester')::int)
      and (filters->>'q' is null or position(lower(filters->>'q') in lower(concat_ws(' ', m.title, coalesce(m.description, ''), s.name, s.code, c.name, d.name, d.code, 'Semester', t.id, 'Unit', m.unit))) > 0)
  )
order by
  case when filters->>'mode' = 'recent' then l.created_at end desc,
  case when filters->>'sort' = 'title' then m.title end,
  m.created_at desc,
  m.id
limit 13
offset least(100000, greatest(0, coalesce((filters->>'offset')::int, 0)))
$$;
revoke execute on function public.library(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.library(uuid, jsonb) to service_role;
alter function public.library(uuid, jsonb) set search_path = pg_catalog, public, pg_temp;

-- 8. Update settle() to handle both plan orders and single-material paid PDF download orders idempotently.
create or replace function public.settle(provider_id text, payment_id text, amount int, state text)
returns boolean
language plpgsql
as $$
declare
  o public.orders%rowtype;
  duration int;
  dl boolean := true;
begin
  select * into strict o from public.orders where provider_order = provider_id for update;
  if amount <> o.amount_paise or state not in ('captured', 'failed') then
    raise exception 'invalid event';
  end if;
  if o.status = 'paid' then
    return true;
  end if;
  insert into public.payment_transactions(order_id, provider_payment, status)
  values(o.id, payment_id, state)
  on conflict(provider_payment) do update
    set status = excluded.status
    where public.payment_transactions.order_id = o.id;
  if not found then
    raise exception 'payment mismatch';
  end if;
  update public.orders
  set status = case when state = 'captured' then 'paid' else 'failed' end
  where id = o.id;
  if state = 'captured' then
    if o.plan_id is not null then
      select days, download into duration, dl from public.access_plans where id = o.plan_id;
      insert into public.entitlements(user_id, plan_id, material_id, order_id, can_download, expires_at)
      values(
        o.user_id,
        o.plan_id,
        o.material_id,
        o.id,
        coalesce(dl, true),
        case when duration is not null then now() + duration * interval '1 day' else null end
      )
      on conflict (order_id) do nothing;
    else
      insert into public.entitlements(user_id, plan_id, material_id, order_id, can_download, expires_at)
      values(o.user_id, null, o.material_id, o.id, true, null)
      on conflict (order_id) do nothing;
    end if;
  end if;
  return true;
end $$;
revoke execute on function public.settle(text, text, int, text) from public, anon, authenticated;
grant execute on function public.settle(text, text, int, text) to service_role;
alter function public.settle(text, text, int, text) set search_path = pg_catalog, public, pg_temp;

-- 9. Real-time admin dashboard stats RPC (service_role only).
create or replace function public.admin_stats()
returns jsonb
language sql
stable
as $$
select jsonb_build_object(
  'students', (select count(*) from public.profiles where not admin),
  'suspended_students', (select count(*) from public.profiles where not admin and suspended),
  'departments', (select count(*) from public.departments),
  'subjects', (select count(*) from public.subjects),
  'pdfs', (select count(*) from public.material_files),
  'published_materials', (select count(*) from public.materials where published),
  'views', (select count(*) from public.access_logs where action = 'read'),
  'downloads', (select count(*) from public.access_logs where action = 'download'),
  'paid_orders', (select count(*) from public.orders where status = 'paid'),
  'failed_orders', (select count(*) from public.orders where status = 'failed'),
  'revenue_paise', coalesce((select sum(amount_paise) from public.orders where status = 'paid'), 0),
  'recent_activities', coalesce((
    select jsonb_agg(row_to_json(t)) from (
      select a.id, a.action, a.target, a.created_at, p.full_name as actor_name, p.email as actor_email
      from public.admin_audit_logs a
      left join public.profiles p on p.id = a.user_id
      order by a.created_at desc
      limit 12
    ) t
  ), '[]'::jsonb)
)
$$;
revoke execute on function public.admin_stats() from public, anon, authenticated;
grant execute on function public.admin_stats() to service_role;
alter function public.admin_stats() set search_path = pg_catalog, public, pg_temp;
