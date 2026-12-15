-- One-off bootstrap: while nobody has access yet, the earliest existing login becomes admin.
-- Does nothing once anyone has access, so it is safe to re-run.
insert into public.app_users (user_id, email, is_admin)
select id, lower(email), true
from auth.users
where not exists (select 1 from public.app_users)
order by created_at
limit 1;
