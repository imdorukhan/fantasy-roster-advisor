-- Review-only provisioning candidate. Never run automatically or on startup.
-- Requires separate administrator approval and authority to create roles and transfer ownership.
-- sc3_budget_app is deliberately NOLOGIN; enable login only with independently approved credential provisioning.
-- Fresh installation only: existing objects intentionally cause failure.
begin;
create role sc3_budget_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
create role sc3_budget_app nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
-- Temporary SET membership is needed by a non-superuser role administrator on PG16+.
grant sc3_budget_owner to current_user with inherit false, set true;
create schema sc3_native_budget;
revoke all on schema sc3_native_budget from public, anon, authenticated, sc3_app, sc3_budget_app;
grant usage on schema sc3_native_budget to sc3_budget_owner, sc3_budget_app;
grant create on schema sc3_native_budget to sc3_budget_owner;
create table sc3_native_budget.owner_budget (
  scope text primary key check (scope = '478.l.85892.t.5'),
  next_allowed timestamptz not null
);
revoke all on table sc3_native_budget.owner_budget from public, anon, authenticated, sc3_app, sc3_budget_app;
alter table sc3_native_budget.owner_budget enable row level security;
alter table sc3_native_budget.owner_budget force row level security;
create policy internal_budget on sc3_native_budget.owner_budget
  for all to sc3_budget_owner using (scope = '478.l.85892.t.5')
  with check (scope = '478.l.85892.t.5');
alter table sc3_native_budget.owner_budget owner to sc3_budget_owner;
create function sc3_native_budget.reserve_owner_budget()
returns boolean
language sql volatile security definer
set search_path = pg_catalog
as $function$
  with reservation as (
    insert into sc3_native_budget.owner_budget(scope,next_allowed)
    values ('478.l.85892.t.5',pg_catalog.clock_timestamp()+interval '105 seconds')
    on conflict(scope) do update
      set next_allowed=pg_catalog.clock_timestamp()+interval '105 seconds'
      where sc3_native_budget.owner_budget.next_allowed<=pg_catalog.clock_timestamp()
    returning 1
  )
  select exists(select 1 from reservation)
$function$;
revoke all on function sc3_native_budget.reserve_owner_budget() from public, anon, authenticated, sc3_app;
grant execute on function sc3_native_budget.reserve_owner_budget() to sc3_budget_app;
alter function sc3_native_budget.reserve_owner_budget() owner to sc3_budget_owner;
revoke create on schema sc3_native_budget from sc3_budget_owner;
revoke set option for sc3_budget_owner from current_user;
commit;
