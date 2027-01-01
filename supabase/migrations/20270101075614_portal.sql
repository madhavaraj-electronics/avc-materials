create table departments(id uuid primary key default gen_random_uuid(), code text unique not null, name text unique not null, active boolean not null default true, created_at timestamptz default clock_timestamp());
create table semesters(id int primary key check(id between 1 and 8), active boolean not null default true,created_at timestamptz default now());
insert into semesters select generate_series(1,8);
insert into departments(code,name) values
('ECE','Electronics & Communication Engineering'),('CSE','Computer Science & Engineering'),('EEE','Electrical & Electronics Engineering'),('MECH','Mechanical Engineering'),('CIVIL','Civil Engineering'),('AI & DS','Artificial Intelligence & Data Science');
create table profiles(id uuid primary key references auth.users on delete cascade, full_name text not null, register_number text unique not null check(register_number ~ '^[A-Z0-9-]{4,32}$'),email text not null,department_id uuid not null references departments,semester int not null references semesters,admission_year int not null check(admission_year between 1900 and 2100),approved boolean not null default false,admin boolean not null default false,created_at timestamptz default now());
create function public.register_student() returns trigger language plpgsql security definer set search_path='' as $$
declare m jsonb:=new.raw_user_meta_data;
begin
insert into public.profiles(id,full_name,register_number,email,department_id,semester,admission_year)
values(new.id,left(trim(m->>'full_name'),100),upper(trim(m->>'register_number')),new.email,(m->>'department_id')::uuid,(m->>'semester')::int,(m->>'admission_year')::int);
return new;
end $$;
revoke execute on function register_student from public,anon,authenticated;
create trigger student after insert on auth.users for each row execute function register_student();
create table subjects(id uuid primary key default gen_random_uuid(),name text not null,code text not null,regulation text not null,description text,image text,units int not null check(units between 1 and 50),created_at timestamptz default now(),unique(code,regulation));
create table subject_offerings(id uuid primary key default gen_random_uuid(),subject_id uuid not null references subjects,department_id uuid not null references departments,semester int not null references semesters,created_at timestamptz default now(),unique(department_id,semester,subject_id));
create index on subject_offerings(subject_id);
create table material_categories(id uuid primary key default gen_random_uuid(),name text unique not null,created_at timestamptz default now());
insert into material_categories(name) select unnest(array['Official syllabus','Unit-wise notes','Important questions','3-mark questions','12-mark questions','Previous-year question papers','Question banks','Model papers','Laboratory manuals','Reference materials','Video links']);
create table materials(id uuid primary key default gen_random_uuid(),subject_id uuid not null references subjects,category_id uuid not null references material_categories,title text not null,unit int check(unit between 1 and 50),video text, published boolean not null default false,access text not null check(access in ('free','preview','premium','download')),created_at timestamptz default now(),check(video is null or (access='free' and video like 'https://%')));
create index on materials(subject_id,unit);
create index on materials(category_id);
create index on materials(created_at desc) where published;
create table material_files(id uuid primary key default gen_random_uuid(),material_id uuid unique not null references materials on delete cascade,path text unique not null,size_bytes int not null,pages int not null,created_at timestamptz default now());
create table bookmarks(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles on delete cascade,material_id uuid not null references materials on delete cascade,created_at timestamptz default now(),unique(user_id,material_id));
create table announcements(id uuid primary key default gen_random_uuid(),title text not null,body text not null,created_at timestamptz default now());
create table access_plans(id uuid primary key default gen_random_uuid(),name text unique not null,price_paise int not null check(price_paise>0),material_id uuid references materials, subject_id uuid references subjects,semester int references semesters,days int check(days>0),download boolean not null default false,active boolean not null default false,created_at timestamptz default now(),check(num_nonnulls(material_id,subject_id,semester)=1 or (num_nonnulls(material_id,subject_id,semester)=0 and days is not null)));
create table orders(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles,plan_id uuid not null references access_plans,provider_order text unique not null,amount_paise int not null check(amount_paise>0),status text not null default 'created' check(status in ('created','paid','failed')),created_at timestamptz default now());
create table payment_transactions(id uuid primary key default gen_random_uuid(),order_id uuid not null references orders,provider_payment text unique not null,status text not null check(status in ('captured','failed')),created_at timestamptz default now());
create table entitlements(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles,plan_id uuid not null references access_plans,order_id uuid unique references orders,expires_at timestamptz,created_at timestamptz default now());
create index on entitlements(user_id,expires_at);
create table access_logs(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles,material_id uuid references materials on delete set null,page int not null,action text not null,created_at timestamptz default now());
create index on access_logs(user_id,created_at desc);
create table admin_audit_logs(id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles,action text not null,target text not null,created_at timestamptz default now());
create table limits(key text primary key,hits int not null,created_at timestamptz default now());
create function throttle(k text,maximum int) returns boolean language sql as $$
insert into limits values(k,1,now()) on conflict(key) do update set hits=case when limits.created_at<now()-interval '1 minute' then 1 else limits.hits+1 end,created_at=case when limits.created_at<now()-interval '1 minute' then now() else limits.created_at end returning hits<=maximum
$$;
create function live_session(sid uuid,uid uuid) returns boolean language sql security definer set search_path='' as $$
select exists(select from auth.sessions where id=sid and user_id=uid and (not_after is null or not_after>now()))
$$;
do $$ declare t text;begin
foreach t in array array['departments','semesters','profiles','subjects','subject_offerings','material_categories','materials','material_files','bookmarks','announcements','access_plans','orders','payment_transactions','entitlements','access_logs','admin_audit_logs','limits'] loop
execute format('alter table public.%I enable row level security',t);
execute format('revoke all on public.%I from public,anon,authenticated',t);
execute format('grant select,insert,update,delete on public.%I to service_role',t);
end loop;end $$;
grant select on departments,semesters to anon,authenticated;
create policy visible on departments for select to anon,authenticated using(active);
create policy visible on semesters for select to anon,authenticated using(active);
grant select on profiles to authenticated;
create policy own on profiles for select to authenticated using(id=(select auth.uid()));
revoke execute on function throttle,live_session from public,anon,authenticated;
grant execute on function throttle,live_session to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('materials','materials',false,4000000,array['application/pdf']);
create function library(uid uuid,filters jsonb) returns table(
 id uuid,title text,unit int,access text,video text,category text,subject text,code text,saved boolean,last_page int
) language sql stable as $$
select m.id,m.title,m.unit,m.access,m.video,c.name,s.name,s.code,b.id is not null,l.page
from materials m join subjects s on m.subject_id=s.id join material_categories c on c.id=m.category_id
left join bookmarks b on b.user_id=uid and b.material_id=m.id
left join lateral (select a.page,a.created_at from access_logs a where a.user_id=uid and a.material_id=m.id and a.action='read' order by a.created_at desc limit 1) l on true
where m.published and (m.video is not null or exists(select from material_files f where f.material_id=m.id))
and (filters->>'id' is null or m.id=(filters->>'id')::uuid)
and (filters->>'subject' is null or s.id=(filters->>'subject')::uuid)
and (filters->>'category' is null or c.id=(filters->>'category')::uuid)
and (filters->>'unit' is null or m.unit=(filters->>'unit')::int)
and (filters->>'mode' is distinct from 'saved' or b.id is not null)
and (filters->>'mode' is distinct from 'recent' or l.page is not null)
and exists(select from subject_offerings o join departments d on d.id=o.department_id join semesters t on t.id=o.semester
where o.subject_id=s.id and d.active and t.active
and (filters->>'department' is null or d.id=(filters->>'department')::uuid)
and (filters->>'semester' is null or t.id=(filters->>'semester')::int)
and (filters->>'q' is null or position(lower(filters->>'q') in lower(concat_ws(' ',m.title,s.name,s.code,c.name,d.name,d.code,'Semester',t.id,'Unit',m.unit)))>0))
order by case when filters->>'mode'='recent' then l.created_at end desc,case when filters->>'sort'='title' then m.title end,m.created_at desc,m.id
limit 13 offset least(100000,greatest(0,(filters->>'offset')::int))
$$;
revoke execute on function library from public,anon,authenticated;
grant execute on function library to service_role;
create index on access_logs(user_id,material_id,created_at desc);
create function settle(provider_id text,payment_id text,amount int,state text) returns boolean language plpgsql as $$
declare o orders%rowtype;duration int;
begin
select * into strict o from orders where provider_order=provider_id for update;
if amount<>o.amount_paise or state not in ('captured','failed') then raise exception 'invalid event';end if;
if o.status='paid' then return true;end if;
insert into payment_transactions(order_id,provider_payment,status) values(o.id,payment_id,state)
on conflict(provider_payment) do update set status=excluded.status where payment_transactions.order_id=o.id;
if not found then raise exception 'payment mismatch';end if;
update orders set status=case when state='captured' then 'paid' else 'failed' end where id=o.id;
if state='captured' then
select days into duration from access_plans where id=o.plan_id;
insert into entitlements(user_id,plan_id,order_id,expires_at) values(o.user_id,o.plan_id,o.id,now()+duration*interval '1 day');
end if;
return true;
end $$;
revoke execute on function settle from public,anon,authenticated;
grant execute on function settle to service_role;

-- Pin routine resolution to the built-in and application schemas.
alter function public.throttle(text,integer) set search_path = pg_catalog,public,pg_temp;
alter function public.library(uuid,jsonb) set search_path = pg_catalog,public,pg_temp;
alter function public.settle(text,text,integer,text) set search_path = pg_catalog,public,pg_temp;
