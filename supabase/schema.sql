-- Procedural Documents app — Supabase schema.
-- Run once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to re-run: it creates what is missing and replaces functions and policies.

-- ---------------------------------------------------------------- users of the app
-- A row here gives an existing Supabase Auth user access. is_admin = can edit everything.
create table if not exists public.app_users (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text,
  display_name text,
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now()
);

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users where user_id = auth.uid());
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users where user_id = auth.uid() and is_admin);
$$;

-- Admins give an existing Supabase Auth user (created in Authentication → Users) access by email.
create or replace function public.grant_access(p_email text, p_admin boolean default false) returns text
language plpgsql security definer set search_path = public, auth as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'Only admins can grant access'; end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    return 'No login exists for ' || p_email || '. Create it first in Supabase: Authentication → Users → Add user.';
  end if;
  insert into public.app_users (user_id, email, is_admin) values (v_id, lower(trim(p_email)), p_admin)
  on conflict (user_id) do update set is_admin = excluded.is_admin, email = excluded.email;
  return 'ok';
end $$;

-- ---------------------------------------------------------------- PD content (units, roles, steps, KPIs…)
create table if not exists public.content (
  id         int primary key default 1 check (id = 1),
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

-- Every change is kept (at most one snapshot per user every 5 minutes) so edits can be traced and restored.
create table if not exists public.content_history (
  id       bigserial primary key,
  data     jsonb not null,
  saved_at timestamptz not null default now(),
  saved_by uuid,
  saved_by_email text
);

create or replace function public.snapshot_content() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.content_history
    where saved_by = auth.uid() and saved_at > now() - interval '5 minutes'
  ) then
    insert into public.content_history (data, saved_by, saved_by_email)
    values (new.data, auth.uid(), (select email from public.app_users where user_id = auth.uid()));
  else
    update public.content_history set data = new.data, saved_at = now()
    where id = (select max(id) from public.content_history where saved_by = auth.uid());
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists content_snapshot on public.content;
create trigger content_snapshot before insert or update on public.content
for each row execute function public.snapshot_content();

-- ---------------------------------------------------------------- employees and who holds which role
create table if not exists public.employees (
  id         uuid primary key default gen_random_uuid(),
  full_name  text not null,
  phone      text,
  email      text,
  notes      text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- Roles live in the PD content; an employee can be assigned to any role for a period of time.
create table if not exists public.role_assignments (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  role_id     text not null,
  start_date  date not null default current_date,
  end_date    date,
  notes       text,
  created_at  timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create index if not exists role_assignments_role_idx on public.role_assignments (role_id);

-- ---------------------------------------------------------------- monitoring visits (performance checklists)
create table if not exists public.visits (
  id          uuid primary key default gen_random_uuid(),
  role_id     text not null,
  role_name   text,
  unit_id     text,
  unit_name   text,
  employee_id uuid references public.employees(id) on delete set null,
  staff_name  text,
  monitor     text,
  visit_date  date not null,
  items       jsonb not null default '[]',
  kpis        jsonb not null default '[]',
  notes       text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists visits_date_idx on public.visits (visit_date);

-- ---------------------------------------------------------------- row level security
alter table public.app_users        enable row level security;
alter table public.content          enable row level security;
alter table public.content_history  enable row level security;
alter table public.employees        enable row level security;
alter table public.role_assignments enable row level security;
alter table public.visits           enable row level security;

drop policy if exists app_users_read  on public.app_users;
drop policy if exists app_users_admin on public.app_users;
create policy app_users_read  on public.app_users for select using (user_id = auth.uid() or public.is_admin());
create policy app_users_admin on public.app_users for all    using (public.is_admin()) with check (public.is_admin());

drop policy if exists content_read  on public.content;
drop policy if exists content_write on public.content;
create policy content_read  on public.content for select using (public.is_staff());
create policy content_write on public.content for all    using (public.is_admin()) with check (public.is_admin());

drop policy if exists history_read on public.content_history;
create policy history_read on public.content_history for select using (public.is_admin());

drop policy if exists employees_read  on public.employees;
drop policy if exists employees_write on public.employees;
create policy employees_read  on public.employees for select using (public.is_staff());
create policy employees_write on public.employees for all    using (public.is_admin()) with check (public.is_admin());

drop policy if exists assignments_read  on public.role_assignments;
drop policy if exists assignments_write on public.role_assignments;
create policy assignments_read  on public.role_assignments for select using (public.is_staff());
create policy assignments_write on public.role_assignments for all    using (public.is_admin()) with check (public.is_admin());

drop policy if exists visits_read  on public.visits;
drop policy if exists visits_write on public.visits;
create policy visits_read  on public.visits for select using (public.is_staff());
create policy visits_write on public.visits for all    using (public.is_admin()) with check (public.is_admin());

-- Nobody signed-out can call the helper functions directly.
revoke execute on function public.grant_access(text, boolean) from anon;
