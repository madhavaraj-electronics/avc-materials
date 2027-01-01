import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
test("migration, approval defaults, RLS, register numbers and private files", async () => {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;create schema storage;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
create table auth.sessions(id uuid,user_id uuid,not_after timestamptz);
create function auth.uid() returns uuid language sql as $$select '00000000-0000-4000-8000-000000000001'::uuid$$;
create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);`);
  for (const file of readdirSync("supabase/migrations").sort())
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  const add = (n: number, reg: string) =>
    db.exec(
      `insert into auth.users select '00000000-0000-4000-8000-00000000000${n}','test@example.org',jsonb_build_object('admin',true,'approved',true,'full_name','Test','register_number','${reg}','department_id',id,'semester',1,'admission_year',2025) from departments limit 1`,
    );
  await add(1, "abcd");
  await add(2, "efgh");
  await assert.rejects(add(3, "ABCD"));
  assert.deepEqual(
    (await db.query("select public from storage.buckets")).rows,
    [{ public: false }],
  );
  assert.equal(
    (
      await db.query(
        "select * from pg_tables where schemaname='public' and not rowsecurity",
      )
    ).rows.length,
    0,
  );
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
  await db.exec("set role authenticated");
  assert.deepEqual(
    (await db.query("select approved,admin,register_number from profiles"))
      .rows,
    [{ approved: false, admin: false, register_number: "ABCD" }],
  );
  for (const q of [
    "update profiles set admin=true",
    "update profiles set approved=true",
    "select * from material_files",
    "select * from entitlements",
    "delete from departments",
    "select * from library(auth.uid(),'{}')",
  ])
    await assert.rejects(db.exec(q));
  await db.exec("reset role;set role anon");
  assert.equal((await db.query("select * from departments")).rows.length, 6);
  await assert.rejects(db.query("select * from profiles"));
  await db.exec(`reset role;
insert into access_plans(name,price_paise,days) values('Test',100,30);
insert into orders(user_id,plan_id,provider_order,amount_paise) select auth.uid(),id,'one',100 from access_plans;`);
  await assert.rejects(db.exec("select settle('one','bad',1,'captured')"));
  await db.exec("select settle('one','failed',100,'failed')");
  assert.equal((await db.query("select * from entitlements")).rows.length, 0);
  for (let i = 0; i < 2; i++)
    await db.exec("select settle('one','paid',100,'captured')");
  assert.equal((await db.query("select * from entitlements")).rows.length, 1);
  await db.exec(`
    insert into subjects(name,code,regulation,units) values('Fixture','TEST123','TEST',3);
    insert into subject_offerings(subject_id,department_id,semester)
      select s.id,d.id,2 from subjects s cross join departments d limit 2;
    insert into materials(subject_id,category_id,title,unit,access,published,video)
      select s.id,c.id,'Example resource',1,'free',true,'https://example.org'
      from subjects s cross join material_categories c limit 1;
    insert into bookmarks(user_id,material_id) select auth.uid(),id from materials;
  `);
  const search = async (filter: object) =>
    (await db.query("select * from library(auth.uid(), $1::jsonb)", [
      JSON.stringify(filter),
    ])).rows.length;
  assert.equal(await search({ q: "test123", semester: 2, unit: 1 }), 1);
  assert.equal(await search({ mode: "saved" }), 1);
  assert.equal(await search({ unit: 2 }), 0);
  await db.exec("update materials set published=false");
  assert.equal(await search({}), 0);
  await db.close();
});
