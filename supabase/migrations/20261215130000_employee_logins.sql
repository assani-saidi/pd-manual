-- Each employee can have one login (created by the staff-admin function).
alter table public.employees add column if not exists user_id uuid unique references auth.users(id) on delete set null;
alter table public.employees add column if not exists login text;
