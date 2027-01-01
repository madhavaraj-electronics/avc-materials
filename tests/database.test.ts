import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";

test("migrations, simplified student signup, RLS, stats, and paid PDF settlement", async () => {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;create schema storage;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
create table auth.sessions(id uuid,user_id uuid,not_after timestamptz);
create function auth.uid() returns uuid language sql as $$select '00000000-0000-4000-8000-000000000001'::uuid$$;
create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);`);

  for (const file of readdirSync("supabase/migrations").sort()) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }

  // Student 1 signs up with optional metadata AND malicious admin=true claim (must be ignored).
  await db.exec(
    `insert into auth.users select '00000000-0000-4000-8000-000000000001','one@example.org',jsonb_build_object('admin',true,'suspended',true,'full_name','Student One','register_number','abcd','department_id',id,'semester',1,'admission_year',2025) from departments limit 1`,
  );
  // Student 2 signs up with ONLY full_name (no register number, department, semester, or year).
  await db.exec(
    `insert into auth.users values('00000000-0000-4000-8000-000000000002','two@example.org','{"full_name":"Student Two"}'::jsonb)`,
  );
  // Duplicate register number (case-insensitive) must still be rejected.
  await assert.rejects(
    db.exec(
      `insert into auth.users values('00000000-0000-4000-8000-000000000003','dup@example.org','{"full_name":"Dup","register_number":"ABCD"}'::jsonb)`,
    ),
  );

  // Storage bucket must stay private.
  assert.deepEqual(
    (await db.query("select public from storage.buckets")).rows,
    [{ public: false }],
  );

  // Every table in public schema must have RLS enabled.
  assert.equal(
    (
      await db.query(
        "select * from pg_tables where schemaname='public' and not rowsecurity",
      )
    ).rows.length,
    0,
  );

  // Session checks.
  await db.exec(
    `insert into auth.sessions values(auth.uid(),auth.uid(),now()-interval '1 hour')`,
  );
  assert.deepEqual(
    (await db.query("select live_session(auth.uid(),auth.uid()) as active"))
      .rows,
    [{ active: false }],
  );
  await db.exec(`update auth.sessions set not_after=null`);
  assert.deepEqual(
    (await db.query("select live_session(auth.uid(),auth.uid()) as active"))
      .rows,
    [{ active: true }],
  );

  // Authenticated student sees only own profile, approved=true, suspended=false, admin=false.
  await db.exec("set role authenticated");
  assert.deepEqual(
    (await db.query("select approved,suspended,admin,register_number from profiles"))
      .rows,
    [{ approved: true, suspended: false, admin: false, register_number: "ABCD" }],
  );
  for (const q of [
    "update profiles set admin=true",
    "update profiles set suspended=false",
    "select * from material_files",
    "select * from entitlements",
    "select * from site_settings",
    "delete from departments",
    "select * from library(auth.uid(),'{}')",
    "select admin_stats()",
  ]) {
    await assert.rejects(db.exec(q));
  }

  // Anonymous role sees only active departments/semesters/regulations.
  await db.exec("reset role;set role anon");
  assert.equal((await db.query("select * from departments")).rows.length, 6);
  await assert.rejects(db.query("select * from profiles"));
  await assert.rejects(db.query("select * from site_settings"));

  // Payment settlement for plan orders AND individual paid PDF download orders.
  await db.exec(`reset role;
insert into access_plans(name,price_paise,days,download) values('Test',100,30,true);
insert into orders(user_id,plan_id,provider_order,amount_paise) select auth.uid(),id,'one',100 from access_plans;`);
  await assert.rejects(db.exec("select settle('one','bad',1,'captured')"));
  await db.exec("select settle('one','failed',100,'failed')");
  assert.equal((await db.query("select * from entitlements")).rows.length, 0);
  for (let i = 0; i < 2; i++) {
    await db.exec("select settle('one','paid',100,'captured')");
  }
  assert.equal((await db.query("select * from entitlements")).rows.length, 1);

  // Individual material & library search.
  await db.exec(`
    insert into subjects(name,code,regulation,units) values('Fixture','TEST123','R2021',3);
    insert into subject_offerings(subject_id,department_id,semester)
      select s.id,d.id,2 from subjects s cross join departments d limit 2;
    insert into materials(subject_id,category_id,title,description,unit,access,download_price_paise,published,video)
      select s.id,c.id,'Example resource','Sample notes',1,'free',2500,true,'https://example.org'
      from subjects s cross join material_categories c limit 1;
    insert into bookmarks(user_id,material_id) select auth.uid(),id from materials;
    insert into orders(user_id,material_id,provider_order,amount_paise) select auth.uid(),id,'pdf-order',2500 from materials;
  `);
  await db.exec("select settle('pdf-order','pdf-paid',2500,'captured')");
  assert.equal((await db.query("select * from entitlements")).rows.length, 2);

  const search = async (filter: object) =>
    (
      await db.query("select * from library(auth.uid(), $1::jsonb)", [
        JSON.stringify(filter),
      ])
    ).rows.length;
  assert.equal(await search({ q: "test123", semester: 2, unit: 1 }), 1);
  assert.equal(await search({ mode: "saved" }), 1);
  assert.equal(await search({ unit: 2 }), 0);

  // Real-time admin stats RPC reflects actual records.
  const statsRow = (await db.query("select admin_stats() as stats")).rows[0] as {
    stats: { students: number; departments: number; subjects: number; paid_orders: number; revenue_paise: number };
  };
  assert.equal(statsRow.stats.students, 2);
  assert.equal(statsRow.stats.departments, 6);
  assert.equal(statsRow.stats.subjects, 1);
  assert.equal(statsRow.stats.paid_orders, 2);
  assert.equal(statsRow.stats.revenue_paise, 2600);

  await db.exec("update materials set published=false");
  assert.equal(await search({}), 0);
  await db.close();
});
